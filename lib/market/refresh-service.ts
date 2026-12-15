import { z } from "zod";
import { createHash, randomUUID } from "node:crypto";
import { put, head, del } from "@vercel/blob";
import { marketRepository } from "./repository.ts";
import { computeSnapshotSha256 } from "./snapshot-hash.ts";
import { ensureRuntimeRepository } from "./runtime-repository.ts";

const MIN_COVERAGE_RATIO = 0.9;
import {
  appendRefreshHistory,
  archiveSnapshot,
  createAndActivateSnapshot,
  getActiveManifest,
} from "../storage/snapshots.ts";
import {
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

/**
 * A typed refresh error carried by the shared service. Routes catch these and
 * convert them to HTTP responses. Secrets are never included in the message.
 */
export class RefreshError extends Error {
  readonly code: RefreshApiErrorCode;
  readonly status: number;
  constructor(code: RefreshApiErrorCode, message: string, status: number) {
    super(message);
    this.name = "RefreshError";
    this.code = code;
    this.status = status;
  }
}

export const OFFICIAL_PAGE_SIZE = 1000;
const OFFICIAL_MAX_ROWS = 100_000;
const OFFICIAL_PAGE_TIMEOUT_MS = 60_000;

const RESOURCE_ID = "9ef84268-d588-465a-a308-a864a43d0070";
const RESOURCE_URL = `https://api.data.gov.in/resource/${RESOURCE_ID}`;
function getMarketDataFallbackUrl(): string {
  return (
    process.env.MARKET_DATA_FALLBACK_URL?.trim() ||
    "https://api.dharun.dev/v1/mandi"
  );
}
const PUBLISHER = "Ministry of Agriculture and Farmers Welfare, Department of Agriculture and Farmers Welfare";
const DATASET = "Current Daily Price of Various Commodities from Various Markets (Mandi)";
const SOURCE_ID = "src-ogd-agmarknet-daily-mandi";
const SOURCE_URL = "https://data.gov.in/resource/current-daily-price-various-commodities-various-markets-mandi";
const FALLBACK_SOURCE_ID = "src-ogd-agmarknet-daily-mandi-fallback";
const FALLBACK_SOURCE_PUBLISHER = "India API mirror of Agmarknet / data.gov.in";
const FALLBACK_SOURCE_URL = "https://api.dharun.dev/v1/mandi";

type RefreshSourceSpec = Pick<
  SourceRef,
  "id" | "publisher" | "dataset" | "url" | "method"
>;

const OFFICIAL_SOURCE: RefreshSourceSpec = {
  id: SOURCE_ID,
  publisher: PUBLISHER,
  dataset: DATASET,
  url: SOURCE_URL,
  method: "official_api",
};

const FALLBACK_SOURCE: RefreshSourceSpec = {
  id: FALLBACK_SOURCE_ID,
  publisher: FALLBACK_SOURCE_PUBLISHER,
  dataset: DATASET,
  url: FALLBACK_SOURCE_URL,
  method: "official_fallback",
};

const ENVELOPE_SCHEMA = z.object({
  total: z.number().int().nonnegative(),
  count: z.number().int().nonnegative(),
  records: z.array(z.unknown()).min(1),
});

const MIRROR_ENVELOPE_SCHEMA = z.object({
  data: z.array(z.unknown()),
  meta: z.object({
    total: z.number().int().nonnegative(),
    source: z
      .object({
        retrieved: z.string().optional(),
      })
      .passthrough()
      .optional(),
  }).passthrough(),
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
  if (typeof value !== "number" && typeof value !== "string") return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value).trim());
  if (!match) return null;
  const paise = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(paise) && paise > 0 ? paise : null;
}

function toIsoDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      return null;
    }
    return trimmed;
  }

  const slashMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
  if (!slashMatch) return null;
  const day = Number(slashMatch[1]);
  const month = Number(slashMatch[2]);
  const year = Number(slashMatch[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return `${slashMatch[3]}-${slashMatch[2]}-${slashMatch[1]}`;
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

export function normalizeRefreshRow(record: unknown): RowResult {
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
    const rawDate = value.arrival_date ?? value.date;
    const date = toIsoDate(rawDate);
    if (date === null) throw new RowRejection("invalid_date", String(rawDate));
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
  | {
      status: "ok";
      records: unknown[];
      sourceUpdatedAt: string | undefined;
      source: RefreshSourceSpec;
    }
  | { status: "unreachable" };

const MIRROR_STATE_BATCH_SIZE = 8;
const MIRROR_PAGE_LIMIT = 1000;
const MIRROR_TIMEOUT_MS = 15_000;
const MIRROR_MAX_ROWS = 100_000;

async function fetchMirrorPartition(
  params: { state: string; district?: string; commodity?: string },
): Promise<{ records: unknown[]; total: number; retrieved?: string }> {
  const requestUrl = new URL(getMarketDataFallbackUrl());
  requestUrl.searchParams.set("state", params.state);
  if (params.district !== undefined) {
    requestUrl.searchParams.set("district", params.district);
  }
  if (params.commodity !== undefined) {
    requestUrl.searchParams.set("commodity", params.commodity);
  }
  requestUrl.searchParams.set("limit", String(MIRROR_PAGE_LIMIT));
  requestUrl.searchParams.set("utm_medium", "mandipilot");

  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(requestUrl, {
        headers: {
          accept: "application/json",
          "user-agent": "MandiPilot/2.0",
        },
        signal: AbortSignal.timeout(MIRROR_TIMEOUT_MS),
      });

      if (!response.ok) {
        throw new Error(
          `Mirror responded with HTTP ${response.status} ${response.statusText}`,
        );
      }

      const payload = await response.json();
      const parsed = MIRROR_ENVELOPE_SCHEMA.safeParse(payload);
      if (!parsed.success) {
        throw new Error("Mirror response did not match the expected schema");
      }

      const total = parsed.data.meta.total;
      const records = parsed.data.data;
      if (records.length > total || (total > MIRROR_PAGE_LIMIT && records.length === 0)) {
        throw new Error("Mirror returned an invalid partition size");
      }

      return {
        records,
        total,
        retrieved: parsed.data.meta.source?.retrieved,
      };
    } catch (error) {
      lastError = error;
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 250));
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Mirror request failed");
}

/** Recover a complete state from the mirror's current commodity index when
 * yesterday's district registry no longer covers all of today's rows. */
export async function recoverMirrorStateByCommodity(
  state: string,
  expectedTotal: number,
  readCommodities: (state: string) => Promise<string[]>,
  readPartition: (params: { state: string; commodity: string }) => Promise<{ records: unknown[]; total: number }>,
): Promise<unknown[]> {
  const commodities = await readCommodities(state);
  if (commodities.length === 0 || new Set(commodities).size !== commodities.length) {
    throw new Error("Mirror commodity index is empty or ambiguous");
  }
  const result: unknown[] = [];
  for (let i = 0; i < commodities.length; i += MIRROR_STATE_BATCH_SIZE) {
    const batch = commodities.slice(i, i + MIRROR_STATE_BATCH_SIZE);
    const partitions = await Promise.all(batch.map(async commodity => ({
      commodity, ...await readPartition({ state, commodity }),
    })));
    for (const partition of partitions) {
      if (partition.total > MIRROR_PAGE_LIMIT || partition.records.length !== partition.total ||
          partition.records.some(row => row === null || typeof row !== "object" ||
            (row as Record<string, unknown>).state !== state ||
            (row as Record<string, unknown>).commodity !== partition.commodity)) {
        throw new Error(`Incomplete or mismatched mirror commodity partition: ${state}/${partition.commodity}`);
      }
      result.push(...partition.records);
    }
  }
  if (result.length !== expectedTotal || new Set(result.map(row => JSON.stringify(row))).size !== result.length) {
    throw new Error(`Mirror commodity coverage mismatch for ${state}: ${result.length} of ${expectedTotal}`);
  }
  return result;
}

async function fetchMirrorCommodities(state: string): Promise<string[]> {
  const url = new URL(getMarketDataFallbackUrl().replace(/\/$/, "") + "/commodities");
  url.searchParams.set("state", state);
  url.searchParams.set("utm_medium", "mandipilot");
  const response = await fetch(url, {
    headers: { accept: "application/json", "user-agent": "MandiPilot/2.0" },
    signal: AbortSignal.timeout(MIRROR_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Mirror commodity index returned HTTP ${response.status}`);
  const parsed = z.object({ data: z.array(z.object({ commodity: z.string().min(1) })) }).safeParse(await response.json());
  if (!parsed.success) throw new Error("Mirror commodity index has an invalid format");
  return parsed.data.data.map(item => item.commodity);
}

export async function fetchMirrorLatestData(): Promise<{
  records: unknown[];
  sourceUpdatedAt: string | undefined;
}> {
  await ensureRuntimeRepository();

  const overviewUrl = new URL(getMarketDataFallbackUrl());
  overviewUrl.searchParams.set("limit", "1");
  overviewUrl.searchParams.set("state", "Maharashtra");
  overviewUrl.searchParams.set("utm_medium", "mandipilot");

  const overviewResponse = await fetch(overviewUrl, {
    headers: {
      accept: "application/json",
      "user-agent": "MandiPilot/2.0",
    },
    signal: AbortSignal.timeout(MIRROR_TIMEOUT_MS),
  });
  if (!overviewResponse.ok) {
    throw new Error(
      `Mirror overview responded with HTTP ${overviewResponse.status} ${overviewResponse.statusText}`,
    );
  }

  const overview = MIRROR_ENVELOPE_SCHEMA.safeParse(
    await overviewResponse.json(),
  );
  if (!overview.success) {
    throw new Error("Mirror overview response did not match the expected schema");
  }

  const mirrorTotal = overview.data.meta.total;
  // Mirror "retrieved" is a fetch time, not the upstream publication/update time.
  const sourceUpdatedAt: string | undefined = undefined;

  const states = [
    ...new Set(marketRepository.searchMarkets().map((market) => market.state)),
  ].sort(compareText);

  if (states.length === 0) {
    throw new Error("No served states are available for mirror partitioning");
  }

  const records: unknown[] = [];
  const seenKeys = new Set<string>();
  let partitionRowCount = 0;

  const appendRecords = (partitionRecords: unknown[]) => {
    for (const record of partitionRecords) {
      const key =
        record !== null &&
        typeof record === "object" &&
        !Array.isArray(record)
          ? JSON.stringify(record)
          : JSON.stringify(record);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      records.push(record);
    }
  };

  const stateResults = new Map<
    string,
    { records: unknown[]; total: number; retrieved?: string }
  >();

  for (let index = 0; index < states.length; index += MIRROR_STATE_BATCH_SIZE) {
    const batch = states.slice(index, index + MIRROR_STATE_BATCH_SIZE);
    const results = await Promise.all(
      batch.map(async (state) => ({
        state,
        result: await fetchMirrorPartition({ state }),
      })),
    );
    for (const { state, result } of results) {
      stateResults.set(state, result);
    }
  }

  for (const state of states) {
    const stateResult = stateResults.get(state);
    if (stateResult === undefined) continue;

    if (stateResult.total <= MIRROR_PAGE_LIMIT) {
      if (stateResult.records.length !== stateResult.total) {
        throw new Error(
          `Mirror returned ${stateResult.records.length} of ${stateResult.total} rows for state ${state}`,
        );
      }
      partitionRowCount += stateResult.total;
      appendRecords(stateResult.records);
      continue;
    }

    const districts = [
      ...new Set(
        marketRepository
          .searchMarkets({ state })
          .map((market) => market.district),
      ),
    ].sort(compareText);

    if (districts.length === 0) {
      throw new Error(
        `Mirror state ${state} exceeds ${MIRROR_PAGE_LIMIT} rows but no districts are available for partitioning`,
      );
    }

    const stateRecords: unknown[] = [];
    for (let index = 0; index < districts.length; index += MIRROR_STATE_BATCH_SIZE) {
      const batch = districts.slice(index, index + MIRROR_STATE_BATCH_SIZE);
      const districtResults = await Promise.all(
        batch.map(async (district) => ({
          district,
          result: await fetchMirrorPartition({ state, district }),
        })),
      );

      for (const { district, result } of districtResults) {
        if (result.total > MIRROR_PAGE_LIMIT) {
          throw new Error(
            `Mirror district ${state}/${district} exceeds ${MIRROR_PAGE_LIMIT} rows; refusing to truncate`,
          );
        }
        if (result.records.length !== result.total) {
          throw new Error(
            `Mirror returned ${result.records.length} of ${result.total} rows for ${state}/${district}`,
          );
        }
        stateRecords.push(...result.records);
      }
    }
    const completeState = stateRecords.length === stateResult.total
      ? stateRecords
      : await recoverMirrorStateByCommodity(state, stateResult.total, fetchMirrorCommodities, fetchMirrorPartition);
    partitionRowCount += completeState.length;
    appendRecords(completeState);
  }

  if (partitionRowCount !== mirrorTotal) {
    throw new Error(
      `Mirror partition coverage mismatch: fetched ${partitionRowCount} of ${mirrorTotal} rows`,
    );
  }

  if (records.length !== partitionRowCount) {
    throw new Error(
      `Mirror deduplication changed the row count from ${partitionRowCount} to ${records.length}`,
    );
  }

  if (records.length === 0 || records.length > MIRROR_MAX_ROWS) {
    throw new Error("Mirror returned no usable records");
  }

  return { records, sourceUpdatedAt };
}

/** Validate the complete pagination envelope, never accepting a truncated feed. */
export function validateOfficialPage(
  payload: unknown,
  offset: number,
  previousTotal: number | undefined,
): { total: number; records: unknown[] } | null {
  const envelope = ENVELOPE_SCHEMA.safeParse(payload);
  if (!envelope.success) return null;
  const { total, count, records } = envelope.data;
  if (total > OFFICIAL_MAX_ROWS || (previousTotal !== undefined && previousTotal !== total)) return null;
  const expected = Math.min(OFFICIAL_PAGE_SIZE, total - offset);
  if (expected <= 0 || count !== records.length || records.length !== expected) return null;
  return { total, records };
}

async function fetchLatestOfficialData(): Promise<OfficialFetchOutcome> {
  const apiKey = process.env.DATA_GOV_IN_API_KEY?.trim();

  if (apiKey) {
    const officialApiKey: string = apiKey;
    let total: number | undefined;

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
      } catch (error) {
        console.error("[refresh] official API request failed before response", {
          name: error instanceof Error ? error.name : typeof error,
          message: error instanceof Error ? error.message : String(error),
        });
        return null;
      }

      if (!response.ok) {
        console.error("[refresh] official API returned non-success response", {
          status: response.status,
          statusText: response.statusText,
          contentType: response.headers.get("content-type"),
        });
        return null;
      }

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

      const page = validateOfficialPage(payload, offset, total);
      if (page === null) return null;
      total = page.total;
      return page.records;
    }

    const firstRecords = await fetchPage(0);
    if (firstRecords !== null) {
      const records: unknown[] = [...firstRecords];

      for (
        let offset = OFFICIAL_PAGE_SIZE;
        offset < (total ?? 0) && records.length < OFFICIAL_MAX_ROWS;
        offset += OFFICIAL_PAGE_SIZE
      ) {
        const nextRecords = await fetchPage(offset);
        if (nextRecords === null) {
          break;
        }
        if (nextRecords.length === 0) break;
        records.push(...nextRecords);
      }

      if (records.length > 0) {
        let sourceUpdatedAt: string | undefined;
        for (const record of records) {
          if (
            record !== null &&
            typeof record === "object" &&
            !Array.isArray(record)
          ) {
            const updatedAt = (record as Record<string, unknown>).updated_date;
            if (
              typeof updatedAt === "string" &&
              z.iso.datetime({ offset: true }).safeParse(updatedAt).success
            ) {
              sourceUpdatedAt = updatedAt;
              break;
            }
          }
        }

        if (total !== undefined && records.length === total) {
          return {
            status: "ok",
            records,
            sourceUpdatedAt,
            source: OFFICIAL_SOURCE,
          };
        }

        console.warn(
          "[refresh] official API returned an incomplete page set; falling back to mirror",
        );
      }
    }
  } else {
    console.warn(
      "[refresh] DATA_GOV_IN_API_KEY is missing; falling back to the live mirror",
    );
  }

  try {
    const fallback = await fetchMirrorLatestData();
    return {
      status: "ok",
      records: fallback.records,
      sourceUpdatedAt: fallback.sourceUpdatedAt,
      source: FALLBACK_SOURCE,
    };
  } catch (error) {
    console.error("[refresh] fallback market data mirror failed", {
      name: error instanceof Error ? error.name : typeof error,
      message: error instanceof Error ? error.message : String(error),
    });
    return { status: "unreachable" };
  }
}

export async function buildSnapshotFromRows(
  rows: NormalizedRow[],
  sourceUpdatedAt: string | undefined,
  capturedAt: string,
  source: RefreshSourceSpec = OFFICIAL_SOURCE,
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
    const marketKey = JSON.stringify([row.state, row.district, row.market]);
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

    const commodityKey = JSON.stringify([row.commodity, row.variety]);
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

    const obsKey = JSON.stringify([
      row.state, row.district, row.market, row.commodity, row.variety,
      row.grade, row.date, row.minPaise, row.modalPaise, row.maxPaise,
    ]);
    observations.push({
      id: `obs-${sha256hex(obsKey).slice(0, 20)}`,
      marketId: market.id,
      commodityId: commodity.id,
      date: row.date,
      grade: row.grade,
      modalPaisePerQtl: row.modalPaise,
      minPaisePerQtl: row.minPaise,
      maxPaisePerQtl: row.maxPaise,
      sourceId: source.id,
    });
  }

  const allMarkets = [...marketMap.values()].sort((left, right) => compareText(left.id, right.id));
  const allCommodities = [...commodityMap.values()].sort((left, right) => compareText(left.id, right.id));
  const allObservations = [...observations].sort((a, b) => compareText(a.id, b.id));

  const sourceRef: SourceRef = {
    ...source,
    capturedAt,
    ...(sourceUpdatedAt === undefined
      ? {}
      : { publishedOrUpdatedAt: sourceUpdatedAt }),
    hash: sha256hex(
      JSON.stringify(
        rows.map((r) => ({ ...r, date: r.date })).sort(),
      ),
    ),
  };

  const snapshot: MarketSnapshot = {
    schemaVersion: "1.0.0",
    metadata: {
      schemaVersion: "1.0.0",
      capturedAt,
      ...(sourceUpdatedAt === undefined ? {} : { sourceUpdatedAt }),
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

const REFRESH_LOCK_KEY = "refresh-lock.json";
export const REFRESH_LOCK_TTL_MS = 10 * 60 * 1000; // 10 minutes - crash recovery

export interface RefreshLockPayload {
  ownerToken: string;
  acquiredAt: number;
  ttl: number;
}

export interface LockStorageOps {
  putFn?: (key: string, body: unknown, opts?: Record<string, unknown>) => Promise<unknown>;
  headFn?: (key: string, opts?: Record<string, unknown>) => Promise<{ etag: string; data?: RefreshLockPayload; url?: string } | null>;
  delFn?: (key: string, opts?: Record<string, unknown>) => Promise<unknown>;
}

export function generateOwnerToken(): string {
  return randomUUID();
}

/**
 * Acquires a durable cross-instance refresh lock using Vercel Blob.
 *
 * Every acquisition creates a unique ownership token. Initial acquisition uses
 * create-only semantics (`allowOverwrite: false`). When an existing lock is
 * found, its TTL is checked: if still valid, acquisition fails with
 * CONCURRENT_REFRESH; if expired, the lock is reclaimed via conditional
 * deletion using the blob's current ETag, then acquisition is retried.
 * Crash recovery is preserved: a crashed refresh's lock eventually expires and
 * can be reclaimed.
 *
 * `ops` allows injecting test doubles for `put`, `head`, and `del`.
 */
export async function acquireDistributedLock(
  ops: LockStorageOps = {}
): Promise<{ ownerToken: string } | null> {
  const putFn = ops.putFn ?? put;
  const headFn = ops.headFn ?? head;
  const delFn = ops.delFn ?? del;

  const ownerToken = generateOwnerToken();
  const lockPayload: RefreshLockPayload = {
    ownerToken,
    acquiredAt: Date.now(),
    ttl: REFRESH_LOCK_TTL_MS,
  };

  // Initial acquisition: create-only semantics.
  try {
    await putFn(REFRESH_LOCK_KEY, JSON.stringify(lockPayload), {
      access: "public",
      contentType: "application/json",
      addRandomSuffix: false,
      allowOverwrite: false,
    });
    return { ownerToken };
  } catch {
    // Lock exists - check if it has expired (crashed holder recovery).
  }

  // Read the existing lock to check TTL and get its ETag for conditional deletion.
  let currentEtag: string | undefined;
  let currentOwner: string | undefined;
  let currentAcquiredAt: number | undefined;
  let currentTtl: number | undefined;
  try {
    const headResult = await headFn(REFRESH_LOCK_KEY);
    if (headResult) {
      currentEtag = headResult.etag;
      // Test doubles return lock data directly; production reads the blob URL.
      if ("data" in headResult && headResult.data) {
        const lockData = headResult.data as RefreshLockPayload;
        currentOwner = lockData.ownerToken;
        currentAcquiredAt = lockData.acquiredAt;
        currentTtl = lockData.ttl ?? REFRESH_LOCK_TTL_MS;
      } else if ("url" in headResult && headResult.url) {
        const response = await fetch(headResult.url, { cache: "no-store" });
        if (response.ok) {
          const lockData = (await response.json()) as RefreshLockPayload;
          currentOwner = lockData.ownerToken;
          currentAcquiredAt = lockData.acquiredAt;
          currentTtl = lockData.ttl ?? REFRESH_LOCK_TTL_MS;
        }
      }
    }
  } catch {
    // Fall through - lock is held or unreadable.
    return null;
  }

  // If the lock is still within TTL, acquisition fails.
  if (
    typeof currentAcquiredAt === "number" &&
    typeof currentTtl === "number" &&
    Date.now() - currentAcquiredAt <= currentTtl
  ) {
    return null;
  }

  // Lock is expired. Attempt conditional deletion using the observed ETag.
  // This prevents deleting a lock that was renewed by another instance between
  // our read and our delete attempt.
  if (typeof currentEtag === "string") {
    try {
      await delFn(REFRESH_LOCK_KEY, { ifMatch: currentEtag });
    } catch {
      // Conditional delete failed - another instance renewed or deleted the
      // lock. Treat as still held.
      return null;
    }
  }

  // Retry acquisition after reclaiming the expired lock.
  try {
    await putFn(REFRESH_LOCK_KEY, JSON.stringify(lockPayload), {
      access: "public",
      contentType: "application/json",
      addRandomSuffix: false,
      allowOverwrite: false,
    });
    return { ownerToken };
  } catch {
    // Another instance acquired it first.
    return null;
  }
}

/**
 * Releases the distributed lock only if it is still owned by the current
 * refresh. Reads the lock, verifies ownerToken matches, then conditionally
 * deletes using the observed ETag. An old refresh process can never delete a
 * newer owner's lock.
 *
 * `ops` allows injecting test doubles for `put`, `head`, and `del`.
 */
export async function releaseDistributedLock(
  ownerToken: string,
  ops: LockStorageOps = {}
): Promise<void> {
  const headFn = ops.headFn ?? head;
  const delFn = ops.delFn ?? del;

  let currentEtag: string | undefined;
  let currentOwner: string | undefined;
  try {
    const headResult = await headFn(REFRESH_LOCK_KEY);
    if (headResult) {
      currentEtag = headResult.etag;
      if ("data" in headResult && headResult.data) {
        currentOwner = headResult.data.ownerToken;
      } else if ("url" in headResult && headResult.url) {
        const response = await fetch(headResult.url, { cache: "no-store" });
        if (response.ok) {
          const lockData = (await response.json()) as RefreshLockPayload;
          currentOwner = lockData.ownerToken;
        }
      }
    }
  } catch {
    // Lock no longer exists - already released or expired. Nothing to do.
    return;
  }

  // Only delete if we still own the lock.
  if (currentOwner !== ownerToken) {
    return;
  }

  if (typeof currentEtag === "string") {
    try {
      await delFn(REFRESH_LOCK_KEY, { ifMatch: currentEtag });
    } catch {
      // Best effort - lock may have been renewed or deleted by another instance.
    }
  }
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

/** Never let an older feed silently replace a newer active snapshot. */
export function assertNonRegressingObservationDate(
  observationDate: string,
  activeObservationDate: string | undefined,
): void {
  if (activeObservationDate !== undefined && observationDate < activeObservationDate) {
    throw new RefreshError(
      "VALIDATION_FAILED",
      "The market data feed is older than the active snapshot; the active snapshot was kept.",
      409,
    );
  }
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

  const lockResult = await acquireDistributedLock();
  if (!lockResult) {
    throw new RefreshError(
      "CONCURRENT_REFRESH",
      "A refresh is already in progress",
      409,
    );
  }

  try {
    const currentManifest = await getActiveManifest();
    const currentSnapshotId = currentManifest?.activeSnapshot.id;
    const currentObservationDate = currentManifest?.activeSnapshot.observationDate;

    // Step 1: Fetch official data.
    const fetched = await fetchLatestOfficialData();
    if (fetched.status !== "ok") {
      throw new RefreshError(
        "UPSTREAM_UNAVAILABLE",
        "Market data source could not be reached",
        503,
      );
    }

    const { records, sourceUpdatedAt, source } = fetched;

    // Step 2: Normalize records. Step 3: Reject invalid records (skipped silently).
    const rows: NormalizedRow[] = [];
    for (const record of records) {
      const result = normalizeRefreshRow(record);
      if (result.ok && result.row.state.trim().toLowerCase() === "maharashtra") rows.push(result.row);
    }

    if (rows.length === 0) {
      throw new RefreshError(
        "VALIDATION_FAILED",
        "No valid Maharashtra observations from the market data source",
        422,
      );
    }

    // Step 4: Verify a consistent observation date.
    rows.sort(compareRows);

    const capturedAt = new Date().toISOString();
    const built = await buildSnapshotFromRows(
      rows,
      sourceUpdatedAt,
      capturedAt,
      source,
    );
    if (built === null) {
      throw new RefreshError(
        "VALIDATION_FAILED",
        "Market data source contains mixed observation dates",
        422,
      );
    }

    const { snapshot, observationDate } = built;

    // Steps 6-7: Verify schema and canonical SHA-256 happen inside
    // createAndActivateSnapshot via buildSnapshotActivation.

    // Step 8: Protect against partial official pulls. The live fallback verifies
    // complete source coverage itself, and daily reporting counts legitimately vary.
    await ensureRuntimeRepository();
    const baseline = marketRepository.getSnapshotMetadata();
    const shouldApplyBaselineCoverageGuard = source.method === "official_api";
    if (
      shouldApplyBaselineCoverageGuard &&
      (
        snapshot.metadata.marketCount < baseline.marketCount * MIN_COVERAGE_RATIO ||
        snapshot.metadata.rowCount < baseline.rowCount * MIN_COVERAGE_RATIO
      )
    ) {
      throw new RefreshError(
        "COVERAGE_REGRESSION",
        `The market data feed currently covers ${snapshot.metadata.marketCount} markets and ${snapshot.metadata.rowCount} observations, less than the served snapshot. The served snapshot was kept.`,
        409,
      );
    }

    // Step 9: Check whether the observation date is unchanged.
    const baselineObservationDate = currentObservationDate ?? marketRepository
      .getPriceObservations()
      .reduce((latest, item) => item.date > latest ? item.date : latest, "");
    assertNonRegressingObservationDate(observationDate, baselineObservationDate);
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

    // The pre-migration active Blob can be national while its served view is a
    // separately hashed Maharashtra subset. Archive that exact served view
    // before switching, so its decisions remain verifiable after refresh.
    if (currentManifest && currentManifest.activeSnapshot.sha256 !== baseline.sha256) {
      await archiveSnapshot(marketRepository.getSnapshot(), baselineObservationDate);
    }

    // Steps 10-12: Persist the snapshot Blob, persist the snapshot reference,
    // and activate the manifest - all through the durable writer.
    const { manifest: activeManifest, snapshotId: newSnapshotId } =
      await createAndActivateSnapshot(
        snapshot,
        observationDate,
        sourceUpdatedAt,
        capturedAt,
        trigger,
        previousSnapshotId ?? currentSnapshotId,
      );

    // Content-addressed identity: if the same data resolves to an already
    // active snapshot, report unchanged rather than claiming an update.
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

    // Step 13: Reload the runtime repository so this instance serves the new
    // snapshot immediately.
    await ensureRuntimeRepository({ force: true });

    // Step 14: Verify the active manifest references the new snapshot.
    const verifyManifest = await getActiveManifest();
    if (
      !verifyManifest ||
      verifyManifest.activeSnapshot.id !== newSnapshotId ||
      verifyManifest.activeSnapshot.sha256 !== activeManifest.activeSnapshot.sha256
    ) {
      throw new RefreshError(
        "MANIFEST_UPDATE_FAILED",
        "Active manifest does not reference the newly activated snapshot",
        500,
      );
    }

    // Step 15: Verify the runtime repository serves the same snapshot SHA.
    const runtimeSha = marketRepository.getSnapshotMetadata().sha256;
    if (runtimeSha !== activeManifest.activeSnapshot.sha256) {
      throw new RefreshError(
        "SNAPSHOT_WRITE_FAILED",
        "Runtime repository does not serve the activated snapshot",
        500,
      );
    }

    // Step 16: Record successful refresh history.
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

    // Step 17: Only now return UPDATED.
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
    await releaseDistributedLock(lockResult.ownerToken);
  }
}