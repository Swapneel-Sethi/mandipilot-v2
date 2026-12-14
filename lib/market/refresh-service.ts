import { z } from "zod";
import { createHash } from "node:crypto";
import { createMarketRepository, marketRepository } from "./repository.ts";
import { computeSnapshotSha256 } from "./snapshot-hash.ts";
import { ensureRuntimeRepository } from "./runtime-repository.ts";

const MIN_COVERAGE_RATIO = 0.9;
import {
  appendRefreshHistory,
  buildSnapshotActivation,
  getActiveManifest,
  getSnapshotBlob,
} from "../storage/snapshots.ts";
import {
  MarketSnapshotSchema,
  type MarketSnapshot,
  type PriceObservation,
  type Market,
  type Commodity,
  type SourceRef,
} from "./snapshot-schema.ts";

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

export const OFFICIAL_PAGE_SIZE = 1000;
const OFFICIAL_MAX_ROWS = 100_000;
const OFFICIAL_PAGE_TIMEOUT_MS = 60_000;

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

async function buildSnapshotFromRows(
  rows: NormalizedRow[],
  sourceUpdatedAt: string | undefined,
  capturedAt: string,
): Promise<{ snapshot: MarketSnapshot; observationDate: string } | null> {
  if (rows.length === 0) return null;

  const observationDate = rows[0].date;
  for (const row of rows) {
    if (row.date !== observationDate) return null;
  }

  const marketMap = new Map<string, Market>();
  const commodityMap = new Map<string, Commodity>();
  const observations: PriceObservation[] = [];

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

  const allMarkets = [...marketMap.values()].sort((left, right) => compareText(left.id, right.id));
  const allCommodities = [...commodityMap.values()].sort((left, right) => compareText(left.id, right.id));
  const allObservations = [...observations].sort((a, b) => compareText(a.id, b.id));

  const sourceRef: SourceRef = {
    id: SOURCE_ID,
    publisher: PUBLISHER,
    dataset: DATASET,
    url: SOURCE_URL,
    capturedAt,
    publishedOrUpdatedAt: sourceUpdatedAt,
    method: "official_api",
    hash: sha256hex(JSON.stringify(rows.map((r) => ({ ...r, date: r.date })).sort())),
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

export async function calculateRouteEconomics(
  input: {
    originMarketId: string;
    destinationMarketId: string;
    commodityId: string;
    quantityKg: number;
    priceSelection?: { field: "modal" | "min" | "max"; date?: string; grade?: string | undefined };
    pricePaisePerQtlOverride?: number;
    freightPaisePerTonneKmOverride?: number;
    storageDays?: number;
    applyStorageShrinkage?: boolean;
  },
): Promise<import("../economics/route.ts").RouteResult> {
  return (await import("../economics/route.ts")).calculateRouteEconomics(input);
}

export async function performRefresh(
  trigger: "manual" | "scheduled",
  previousSnapshotId?: string,
): Promise<{
  status: "updated" | "unchanged";
  observationDate: string;
  capturedAt: string;
  snapshotId: string;
  rowCount: number;
  marketCount: number;
  commodityCount: number;
  sha256: string;
  previousSnapshotId: string | undefined;
  message: string;
}> {
  const startTime = Date.now();

  if (!getRefreshMutex()) {
    throw new Error("A refresh is already in progress");
  }

  try {
    const currentManifest = await getActiveManifest();
    const currentSnapshotId = currentManifest?.activeSnapshot.id;
    const currentObservationDate = currentManifest?.activeSnapshot.observationDate;

    const fetched = await fetchLatestOfficialData();
    if (fetched.status !== "ok") {
      throw new Error(
        fetched.status === "no_key"
          ? "Refresh is not configured with the official data source API key"
          : "Official data source could not be reached",
      );
    }

    const { records, sourceUpdatedAt } = fetched;

    const rows: NormalizedRow[] = [];
    for (const record of records) {
      const result = normalizeRow(record);
      if (result.ok) rows.push(result.row);
    }

    if (rows.length === 0) {
      throw new Error("No valid observations from official source");
    }

    rows.sort(compareRows);

    const capturedAt = new Date().toISOString();
    const built = await buildSnapshotFromRows(rows, sourceUpdatedAt, capturedAt);
    if (built === null) {
      throw new Error("Official source contains mixed observation dates");
    }

    const { snapshot, observationDate } = built;

    await ensureRuntimeRepository();
    const baseline =
      currentManifest?.activeSnapshot ?? marketRepository.getSnapshotMetadata();
    if (
      snapshot.metadata.marketCount < baseline.marketCount * MIN_COVERAGE_RATIO ||
      snapshot.metadata.rowCount < baseline.rowCount * MIN_COVERAGE_RATIO
    ) {
      throw new Error(
        `The official feed currently covers ${snapshot.metadata.marketCount} markets and ${snapshot.metadata.rowCount} observations, less than the served snapshot. The served snapshot was kept.`,
      );
    }

    if (observationDate === currentObservationDate) {
      return {
        status: "unchanged",
        observationDate,
        capturedAt,
        snapshotId: currentSnapshotId!,
        rowCount: baseline.rowCount,
        marketCount: baseline.marketCount,
        commodityCount: baseline.commodityCount,
        sha256: baseline.sha256,
        previousSnapshotId: currentManifest?.activeSnapshot.id,
        message: "No newer official market data available",
      };
    }

    const validation = MarketSnapshotSchema.safeParse(snapshot);
    if (!validation.success) {
      throw new Error("Snapshot failed schema validation");
    }

    createMarketRepository(validation.data);

    const { manifest: activeManifest, snapshotId: newSnapshotId } = await buildSnapshotActivation({
      snapshot,
      observationDate,
      capturedAt,
      sourceUpdatedAt,
      sizeBytes: 0,
      triggeredBy: trigger,
      previousSnapshotId: previousSnapshotId ?? currentSnapshotId,
    });

    if (newSnapshotId === currentSnapshotId) {
      return {
        status: "unchanged",
        observationDate,
        capturedAt,
        snapshotId: currentSnapshotId!,
        rowCount: activeManifest.activeSnapshot.rowCount,
        marketCount: activeManifest.activeSnapshot.marketCount,
        commodityCount: activeManifest.activeSnapshot.commodityCount,
        sha256: activeManifest.activeSnapshot.sha256,
        previousSnapshotId: currentManifest?.activeSnapshot.id,
        message: "No newer official market data available",
      };
    }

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
      triggeredBy: trigger,
      durationMs: Date.now() - startTime,
    });

    return {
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
    };
  } finally {
    releaseRefreshMutex();
  }
}