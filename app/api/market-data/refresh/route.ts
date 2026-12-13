import { z } from "zod";
import { createHash } from "node:crypto";
import {
  createMarketRepository,
  marketRepository,
} from "@/lib/market/repository.ts";
import { computeSnapshotSha256 } from "@/lib/market/snapshot-hash.ts";
import { ensureRuntimeRepository } from "@/lib/market/runtime-repository.ts";
import {
  MarketSnapshotSchema,
  type MarketSnapshot,
  type PriceObservation,
  type Market,
  type Commodity,
  type SourceRef,
} from "@/lib/market/snapshot-schema.ts";
import {
  appendRefreshHistory,
  createAndActivateSnapshot,
  getActiveManifest,
} from "@/lib/storage/snapshots.ts";
// A refresh reads the whole official dataset in pages and then validates it,
// so the function needs more wall clock time than a page render.
export const maxDuration = 60;

// The official data.gov.in endpoint is only reliably reachable from an Indian
// region, so the refresh runs in Mumbai rather than the default region.
export const preferredRegion = "bom1";

// The refresh mutation is protected by a server-side bearer token.
// The REFRESH_API_TOKEN environment variable must be set; without it, all
// refresh requests are rejected.
const REFRESH_API_TOKEN = process.env.REFRESH_API_TOKEN?.trim();

function requireRefreshAuth(headers: Headers): { error: { code: string; message: string; status: number } } | null {
  const token = REFRESH_API_TOKEN;
  if (!token) {
    return {
      error: {
        code: "CONFIG_ERROR",
        message: "Refresh API is not configured",
        status: 500,
      },
    };
  }
  const provided = headers.get("authorization");
  if (!provided || !provided.startsWith("Bearer ")) {
    return {
      error: {
        code: "UNAUTHORIZED",
        message: "Missing Bearer token",
        status: 401,
      },
    };
  }
  const providedToken = provided.slice("Bearer ".length).trim();
  if (providedToken !== token) {
    return {
      error: {
        code: "UNAUTHORIZED",
        message: "Invalid refresh token",
        status: 401,
      },
    };
  }
  return null;
}

// The official endpoint resets the connection on limit=all, so the dataset is
// always read in fixed size offset pages.
const OFFICIAL_PAGE_SIZE = 1000;
const OFFICIAL_MAX_ROWS = 100_000;
const OFFICIAL_PAGE_TIMEOUT_MS = 60_000;

// The official source publishes through the day, so an early refresh can cover
// far fewer markets than the snapshot already being served. A refresh may not
// drop below this share of the active snapshot's coverage, because activating a
// thinner feed would break destinations the product already answers for.
const MIN_COVERAGE_RATIO = 0.9;

export const REFRESH_API_ERROR_CODES = [
  "UPSTREAM_UNAVAILABLE",
  "VALIDATION_FAILED",
  "UNCHANGED",
  "COVERAGE_REGRESSION",
  "CONCURRENT_REFRESH",
  "SNAPSHOT_WRITE_FAILED",
  "MANIFEST_UPDATE_FAILED",
  "UPSTREAM_SCHEMA_CHANGED",
  "INTERNAL_ERROR",
  "INVALID_JSON",
  "CONFIG_ERROR",
  "UNAUTHORIZED",
] as const;
export type RefreshApiErrorCode = (typeof REFRESH_API_ERROR_CODES)[number];

/**
 * A refresh request carries no options. There is deliberately no `force` flag:
 * no HTTP client can bypass the coverage guard or the unchanged check, so a
 * materially thinner official feed can never replace a richer verified
 * snapshot through the public endpoint.
 */
const RefreshRequestSchema = z.strictObject({});

export type RefreshRequest = z.infer<typeof RefreshRequestSchema>;

const RefreshResponseSchema = z.strictObject({
  status: z.enum(["updated", "unchanged", "error"]),
  observationDate: z.iso.date().optional(),
  capturedAt: z.iso.datetime({ offset: true }).optional(),
  snapshotId: z.string().min(1).optional(),
  rowCount: z.int().nonnegative().optional(),
  marketCount: z.int().nonnegative().optional(),
  commodityCount: z.int().nonnegative().optional(),
  sha256: z.string().length(64).optional(),
  previousSnapshotId: z.string().min(1).optional(),
  message: z.string().optional(),
  code: z.string().optional(),
  latestAvailableDate: z.iso.date().optional(),
  currentSnapshotId: z.string().min(1).optional(),
});

export type RefreshResponse = z.infer<typeof RefreshResponseSchema>;

const RESOURCE_ID = "9ef84268-d588-465a-a308-a864a43d0070";
const RESOURCE_URL = `https://api.data.gov.in/resource/${RESOURCE_ID}`;
const PUBLISHER = "Ministry of Agriculture and Farmers Welfare, Department of Agriculture and Farmers Welfare";
const DATASET = "Current Daily Price of Various Commodities from Various Markets (Mandi)";
const SOURCE_ID = "src-ogd-agmarknet-daily-mandi";
const SOURCE_URL = "https://data.gov.in/resource/current-daily-price-various-commodities-various-markets-mandi";

const ENVELOPE_SCHEMA = z.object({
  total: z.number().int().nonnegative(),
  count: z.number().int().nonnegative(),
  records: z.array(z.unknown()).min(1),
});

type NormalizedRow = {
  state: string;
  district: string;
  market: string;
  commodity: string;
  variety: string;
  grade: string;
  date: string;
  minPaise: number;
  modalPaise: number;
  maxPaise: number;
};

type RowResult =
  | { ok: true; row: NormalizedRow }
  | { ok: false; reason: string; detail: string };

function normalizeText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized.length > 0 ? normalized : null;
}

function toPaise(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) return null;
  const paise = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(paise) ? paise : null;
}

function toIsoDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${match[3]}-${match[2]}-${match[1]}`;
}

class RowRejection extends Error {
  reason: string;
  detail: string;
  constructor(reason: string, detail: string) {
    super(detail);
    this.name = "RowRejection";
    this.reason = reason;
    this.detail = detail;
  }
}

function requireText(value: unknown, field: string): string {
  const text = normalizeText(value);
  if (text === null) throw new RowRejection("missing_or_invalid_text", field);
  if (text.length > 200) throw new RowRejection("field_too_long", field);
  return text;
}

function normalizeRow(record: unknown): RowResult {
  if (record === null || typeof record !== "object" || Array.isArray(record)) {
    return { ok: false, reason: "not_an_object", detail: typeof record };
  }
  const value = record as Record<string, unknown>;
  try {
    const state = requireText(value.state, "state");
    const district = requireText(value.district, "district");
    const market = requireText(value.market, "market");
    const commodity = requireText(value.commodity, "commodity");
    const variety = normalizeText(value.variety) ?? "";
    const grade = requireText(value.grade, "grade");
    const date = toIsoDate(value.arrival_date);
    if (date === null) throw new RowRejection("invalid_date", String(value.arrival_date));
    const minBase = toPaise(value.min_price);
    if (minBase === null) throw new RowRejection("invalid_price", `min_price=${String(value.min_price)}`);
    const modalBase = toPaise(value.modal_price);
    if (modalBase === null) throw new RowRejection("invalid_price", `modal_price=${String(value.modal_price)}`);
    const maxBase = toPaise(value.max_price);
    if (maxBase === null) throw new RowRejection("invalid_price", `max_price=${String(value.max_price)}`);
    if (!(minBase <= modalBase && modalBase <= maxBase)) {
      throw new RowRejection("invalid_price_order", `${minBase}/${modalBase}/${maxBase}`);
    }
    return {
      ok: true,
      row: { state, district, market, commodity, variety, grade, date, minPaise: minBase, modalPaise: modalBase, maxPaise: maxBase },
    };
  } catch (error) {
    if (error instanceof RowRejection) return { ok: false, reason: error.reason, detail: error.detail };
    throw error;
  }
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareRows(a: NormalizedRow, b: NormalizedRow): number {
  return (
    compareText(a.state, b.state) ||
    compareText(a.district, b.district) ||
    compareText(a.market, b.market) ||
    compareText(a.commodity, b.commodity) ||
    compareText(a.variety, b.variety) ||
    compareText(a.grade, b.grade) ||
    compareText(a.date, b.date) ||
    a.minPaise - b.minPaise ||
    a.modalPaise - b.modalPaise ||
    a.maxPaise - b.maxPaise
  );
}

function toSlug(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function stableId(prefix: string, key: string, readable: string): string {
  const digest = createHash("sha256").update(key).digest("hex").slice(0, 10);
  const slug = toSlug(readable).slice(0, 80);
  return slug.length > 0 ? `${prefix}-${slug}-${digest}` : `${prefix}-${digest}`;
}

function sha256hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

type OfficialFetchOutcome =
  | { status: "ok"; records: unknown[]; sourceUpdatedAt: string | undefined }
  | { status: "no_key" }
  | { status: "unreachable" };

async function fetchLatestOfficialData(): Promise<OfficialFetchOutcome> {
  const apiKey = process.env.DATA_GOV_IN_API_KEY?.trim();
  if (!apiKey) return { status: "no_key" };

  // Narrowed once so the nested page fetch keeps the non-null string type.
  const officialApiKey: string = apiKey;

  let total = OFFICIAL_MAX_ROWS;

  async function fetchPage(offset: number): Promise<unknown[] | null> {
    const requestUrl = new URL(RESOURCE_URL);
    requestUrl.searchParams.set("api-key", officialApiKey);
    requestUrl.searchParams.set("format", "json");
    requestUrl.searchParams.set("limit", String(OFFICIAL_PAGE_SIZE));
    requestUrl.searchParams.set("offset", String(offset));

    let response: Response;
    try {
      response = await fetch(requestUrl, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(OFFICIAL_PAGE_TIMEOUT_MS),
      });
    } catch {
      return null;
    }

    if (!response.ok) return null;

    let rawBody: string;
    try {
      rawBody = await response.text();
    } catch {
      return null;
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return null;
    }

    const envelope = ENVELOPE_SCHEMA.safeParse(payload);
    if (!envelope.success) return null;

    total = Math.min(envelope.data.total, OFFICIAL_MAX_ROWS);
    return envelope.data.records;
  }

  const firstRecords = await fetchPage(0);
  if (firstRecords === null) return { status: "unreachable" };

  const records: unknown[] = [...firstRecords];

  for (
    let offset = OFFICIAL_PAGE_SIZE;
    offset < total && records.length < OFFICIAL_MAX_ROWS;
    offset += OFFICIAL_PAGE_SIZE
  ) {
    const nextRecords = await fetchPage(offset);
    if (nextRecords === null) return { status: "unreachable" };
    if (nextRecords.length === 0) break;
    records.push(...nextRecords);
  }

  if (records.length === 0) return { status: "unreachable" };

  // updated_date is not present on every dataset release, so it is scanned
  // across the payload rather than assumed to sit on the first record.
  let sourceUpdatedAt: string | undefined;
  for (const record of records) {
    if (record === null || typeof record !== "object" || Array.isArray(record)) {
      continue;
    }
    const updatedAt = (record as Record<string, unknown>).updated_date;
    if (typeof updatedAt === "string" && z.iso.datetime({ offset: true }).safeParse(updatedAt).success) {
      sourceUpdatedAt = updatedAt;
      break;
    }
  }

  return { status: "ok", records, sourceUpdatedAt };
}

function buildSnapshotFromRows(
  rows: NormalizedRow[],
  sourceUpdatedAt: string | undefined,
  capturedAt: string,
): { snapshot: MarketSnapshot; observationDate: string } | null {
  if (rows.length === 0) return null;

  const observationDate = rows[0].date;
  for (const row of rows) {
    if (row.date !== observationDate) return null;
  }

  const now = new Date().toISOString();

  const marketMap = new Map<string, Market>();
  const commodityMap = new Map<string, Commodity>();
  const observations: PriceObservation[] = [];
  const sourceHashInput: Record<string, unknown>[] = [];

  for (const row of rows) {
    const marketKey = `${row.state}|${row.district}|${row.market}`;
    let market = marketMap.get(marketKey);
    if (!market) {
      market = {
        id: stableId("mkt", marketKey, `${row.state}-${row.district}-${row.market}`),
        name: row.market,
        district: row.district,
        state: row.state,
      };
      marketMap.set(marketKey, market);
    }

    const commodityKey = `${row.commodity}|${row.variety}`;
    let commodity = commodityMap.get(commodityKey);
    if (!commodity) {
      commodity = {
        id: stableId("cmd", commodityKey, `${row.commodity}-${row.variety}`),
        name: row.commodity,
        variety: row.variety || undefined,
        unit: "quintal",
      };
      commodityMap.set(commodityKey, commodity);
    }

    const obsKey = `${market.id}|${commodity.id}|${row.grade}|${row.date}`;
    observations.push({
      id: stableId("obs", obsKey, `${market.id}-${commodity.id}-${row.grade}-${row.date}`),
      marketId: market.id,
      commodityId: commodity.id,
      date: row.date,
      grade: row.grade,
      modalPaisePerQtl: row.modalPaise,
      minPaisePerQtl: row.minPaise,
      maxPaisePerQtl: row.maxPaise,
      sourceId: SOURCE_ID,
    });
  }

  const allMarkets = [...marketMap.values()].sort((a, b) => compareText(a.id, b.id));
  const allCommodities = [...commodityMap.values()].sort((a, b) => compareText(a.id, b.id));
  const allObservations = [...observations].sort((a, b) => compareText(a.id, b.id));

  const sourceRef: SourceRef = {
    id: SOURCE_ID,
    publisher: PUBLISHER,
    dataset: DATASET,
    url: SOURCE_URL,
    capturedAt,
    publishedOrUpdatedAt: sourceUpdatedAt,
    method: "official_api",
    hash: sha256hex(JSON.stringify(rows.map(r => ({ ...r, date: r.date })).sort())),
  };

  const snapshot: MarketSnapshot = {
    schemaVersion: "1.0.0",
    metadata: {
      schemaVersion: "1.0.0",
      capturedAt,
      sourceUpdatedAt: sourceUpdatedAt ?? capturedAt,
      sha256: "",
      rowCount: allObservations.length,
      marketCount: allMarkets.length,
      commodityCount: allCommodities.length,
    },
    markets: allMarkets,
    commodities: allCommodities,
    priceObservations: allObservations,
    sources: [sourceRef],
  };

  snapshot.metadata.sha256 = computeSnapshotSha256(snapshot);

  return { snapshot, observationDate };
}

let _refreshInProgress = false;

function getRefreshMutex(): boolean {
  if (_refreshInProgress) return false;
  _refreshInProgress = true;
  return true;
}

function releaseRefreshMutex(): void {
  _refreshInProgress = false;
}

function errorResponse(code: RefreshApiErrorCode, message: string, status: number, extra?: Record<string, unknown>): Response {
  const body: RefreshResponse = { status: "error", code, message, ...(extra as object) };
  const parsed = RefreshResponseSchema.safeParse(body);
  return Response.json(parsed.success ? parsed.data : { status: "error", code, message }, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

export async function POST(request: Request): Promise<Response> {
  const startTime = Date.now();

  if (!getRefreshMutex()) {
    return errorResponse("CONCURRENT_REFRESH", "A refresh is already in progress", 409);
  }

  const authError = requireRefreshAuth(request.headers);
  if (authError) {
    return errorResponse(authError.error.code as RefreshApiErrorCode, authError.error.message, authError.error.status);
  }

  try {
    try {
      const rawBody = await request.text();
      const parsed: unknown = rawBody.trim() === "" ? {} : JSON.parse(rawBody);
      // The strict empty schema rejects any field, including `force`, so a
      // caller cannot ask the route to skip its safety checks.
      const validated = RefreshRequestSchema.safeParse(parsed);
      if (!validated.success) throw new Error("Invalid request body");
    } catch {
      return errorResponse("INVALID_JSON", "Invalid request body", 400);
    }

    const currentManifest = await getActiveManifest();
    const currentSnapshotId = currentManifest?.activeSnapshot.id;
    const currentObservationDate = currentManifest?.activeSnapshot.observationDate;

    const fetched = await fetchLatestOfficialData();
    if (fetched.status !== "ok") {
      return errorResponse(
        "UPSTREAM_UNAVAILABLE",
        fetched.status === "no_key"
          ? "Refresh is not configured with the official data source API key"
          : "Official data source could not be reached",
        503,
        { currentSnapshotId, latestAvailableDate: currentObservationDate },
      );
    }

    const { records, sourceUpdatedAt } = fetched;

    const rows: NormalizedRow[] = [];
    for (const record of records) {
      const result = normalizeRow(record);
      if (result.ok) rows.push(result.row);
    }

    if (rows.length === 0) {
      return errorResponse(
        "VALIDATION_FAILED",
        "No valid observations from official source",
        422,
        { currentSnapshotId },
      );
    }

    rows.sort(compareRows);

    const capturedAt = new Date().toISOString();
    const built = buildSnapshotFromRows(rows, sourceUpdatedAt, capturedAt);
    if (built === null) {
      return errorResponse(
        "VALIDATION_FAILED",
        "Official source contains mixed observation dates",
        422,
        { currentSnapshotId },
      );
    }

    const { snapshot, observationDate } = built;

    // Never replace a richer verified snapshot with a thinner partial feed.
    // The baseline is the snapshot actually being served: the active manifest
    // when one exists, otherwise the bundled snapshot the runtime fell back to.
    await ensureRuntimeRepository();
    const baseline =
      currentManifest?.activeSnapshot ?? marketRepository.getSnapshotMetadata();
    if (
      snapshot.metadata.marketCount <
        baseline.marketCount * MIN_COVERAGE_RATIO ||
      snapshot.metadata.rowCount < baseline.rowCount * MIN_COVERAGE_RATIO
    ) {
      return errorResponse(
        "COVERAGE_REGRESSION",
        `The official feed currently covers ${snapshot.metadata.marketCount} markets and ${snapshot.metadata.rowCount} observations, less than the served snapshot. The served snapshot was kept.`,
        409,
        {
          currentSnapshotId,
          observationDate,
          latestAvailableDate: currentObservationDate,
          marketCount: snapshot.metadata.marketCount,
          rowCount: snapshot.metadata.rowCount,
        },
      );
    }


    if (observationDate === currentObservationDate) {
      return errorResponse(
        "UNCHANGED",
        "No newer official market data available",
        200,
        {
          observationDate,
          currentSnapshotId,
          latestAvailableDate: observationDate,
          message: "No newer official market data available",
        },
      );
    }

    const validation = MarketSnapshotSchema.safeParse(snapshot);
    if (!validation.success) {
      return errorResponse(
        "VALIDATION_FAILED",
        "Snapshot failed schema validation",
        422,
        { currentSnapshotId },
      );
    }

    createMarketRepository(validation.data);

    const { manifest: activeManifest, snapshotId: newSnapshotId } = await createAndActivateSnapshot(
      snapshot,
      observationDate,
      sourceUpdatedAt,
      capturedAt,
      "manual",
      currentSnapshotId,
    );

    // The Blob path is content addressed, so a repeat refresh of the same
    // official data resolves to the snapshot that is already active. Report
    // that honestly rather than claiming an update.
    if (newSnapshotId === currentSnapshotId) {
      return errorResponse(
        "UNCHANGED",
        "No newer official market data available",
        200,
        {
          observationDate,
          currentSnapshotId,
          latestAvailableDate: observationDate,
          message: "No newer official market data available",
        },
      );
    }

    // Serve the newly activated snapshot on this instance immediately. Other
    // instances pick it up from the active manifest when their cache expires.
    await ensureRuntimeRepository({ force: true });
    await appendRefreshHistory({
      timestamp: new Date().toISOString(),
      status: "updated",
      observationDate,
      snapshotId: newSnapshotId,
      rowCount: activeManifest.activeSnapshot.rowCount,
      marketCount: activeManifest.activeSnapshot.marketCount,
      commodityCount: activeManifest.activeSnapshot.commodityCount,
      sha256: activeManifest.activeSnapshot.sha256,
      triggeredBy: "manual",
      durationMs: Date.now() - startTime,
    });

    const parsed = RefreshResponseSchema.safeParse({
      status: "updated",
      observationDate,
      capturedAt,
      snapshotId: newSnapshotId,
      rowCount: activeManifest.activeSnapshot.rowCount,
      marketCount: activeManifest.activeSnapshot.marketCount,
      commodityCount: activeManifest.activeSnapshot.commodityCount,
      sha256: activeManifest.activeSnapshot.sha256,
      previousSnapshotId: activeManifest.previousSnapshotId,
      message: `Market data refreshed to ${observationDate}`,
    });
    if (!parsed.success) throw new Error("Response validation failed");

    return Response.json(parsed.data, {
      status: 200,
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    return errorResponse(
      "INTERNAL_ERROR",
      error instanceof Error ? error.message : "Unknown error",
      500,
    );
  } finally {
    releaseRefreshMutex();
  }
}
