import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type {
  Commodity,
  Market,
  MarketSnapshot,
  PriceObservation,
  SourceRef,
} from "../lib/market/snapshot-schema.ts";
import {
  MarketSnapshotSchema,
  SNAPSHOT_SCHEMA_VERSION,
} from "../lib/market/snapshot-schema.ts";

const RESOURCE_ID = "9ef84268-d588-465a-a308-a864a43d0070";
const RESOURCE_URL = `https://api.data.gov.in/resource/${RESOURCE_ID}`;
const PUBLISHER =
  "Ministry of Agriculture and Farmers Welfare, Department of Agriculture and Farmers Welfare";
const DATASET =
  "Current Daily Price of Various Commodities from Various Markets (Mandi)";
const SOURCE_ID = "src-ogd-agmarknet-daily-mandi";
const OUTPUT_PATH = path.join(process.cwd(), "data", "market-snapshot.json");

const EnvelopeSchema = z.object({
  total: z.number().int().nonnegative(),
  count: z.number().int().nonnegative(),
  records: z.array(z.unknown()).min(1),
});

type RejectReason =
  | "not_an_object"
  | "missing_or_invalid_text"
  | "field_too_long"
  | "invalid_date"
  | "invalid_price"
  | "invalid_price_order"
  | "duplicate_observation";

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
  | { ok: false; reason: RejectReason; detail: string };

const rejectionCounts = new Map<RejectReason, number>();
const rejectionExamples = new Map<RejectReason, string[]>();

function reject(reason: RejectReason, detail: string): void {
  rejectionCounts.set(reason, (rejectionCounts.get(reason) ?? 0) + 1);
  const examples = rejectionExamples.get(reason) ?? [];
  if (examples.length < 5) {
    examples.push(detail);
    rejectionExamples.set(reason, examples);
  }
}

function normalizeText(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized.length > 0 ? normalized : null;
}

function toPaise(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) {
    return null;
  }
  const paise = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(paise) ? paise : null;
}

function toIsoDate(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!match) {
    return null;
  }
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return `${match[3]}-${match[2]}-${match[1]}`;
}

class RowRejection extends Error {
  reason: RejectReason;
  detail: string;

  constructor(reason: RejectReason, detail: string) {
    super(detail);
    this.name = "RowRejection";
    this.reason = reason;
    this.detail = detail;
  }
}

function requireText(value: unknown, field: string): string {
  const text = normalizeText(value);
  if (text === null) {
    throw new RowRejection("missing_or_invalid_text", field);
  }
  if (text.length > 200) {
    throw new RowRejection("field_too_long", field);
  }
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
    const variety = requireText(value.variety, "variety");
    const grade = requireText(value.grade, "grade");

    const date = toIsoDate(value.arrival_date);
    if (date === null) {
      throw new RowRejection(
        "invalid_date",
        String(value.arrival_date),
      );
    }

    const minBase = toPaise(value.min_price);
    if (minBase === null) {
      throw new RowRejection("invalid_price", `min_price=${String(value.min_price)}`);
    }
    const modalBase = toPaise(value.modal_price);
    if (modalBase === null) {
      throw new RowRejection(
        "invalid_price",
        `modal_price=${String(value.modal_price)}`,
      );
    }
    const maxBase = toPaise(value.max_price);
    if (maxBase === null) {
      throw new RowRejection("invalid_price", `max_price=${String(value.max_price)}`);
    }

    if (!(minBase <= modalBase && modalBase <= maxBase)) {
      throw new RowRejection(
        "invalid_price_order",
        `${minBase}/${modalBase}/${maxBase}`,
      );
    }

    return {
      ok: true,
      row: {
        state,
        district,
        market,
        commodity,
        variety,
        grade,
        date,
        minPaise: minBase,
        modalPaise: modalBase,
        maxPaise: maxBase,
      },
    };
  } catch (error) {
    if (error instanceof RowRejection) {
      return { ok: false, reason: error.reason, detail: error.detail };
    }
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

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function canonicalize(value: unknown): string {
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalize).join(",")}]`;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const entries: string[] = [];
    for (const key of Object.keys(record).sort()) {
      const child = record[key];
      if (child === undefined) {
        continue;
      }
      entries.push(`${JSON.stringify(key)}:${canonicalize(child)}`);
    }
    return `{${entries.join(",")}}`;
  }
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return JSON.stringify(value);
  }
  throw new Error(`Cannot canonicalize value of type ${typeof value}`);
}

async function main(): Promise<void> {
  const apiKey = process.env.DATA_GOV_IN_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "DATA_GOV_IN_API_KEY is not set. Provide a data.gov.in API key in the environment; never commit it.",
    );
  }

  const requestUrl = new URL(RESOURCE_URL);
  requestUrl.searchParams.set("api-key", apiKey);
  requestUrl.searchParams.set("format", "json");
  requestUrl.searchParams.set("limit", "all");

  const response = await fetch(requestUrl, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(180_000),
  });
  if (!response.ok) {
    throw new Error(
      `Official resource request failed: ${response.status} ${response.statusText}`,
    );
  }

  const rawBody = await response.text();
  const rawHash = sha256(rawBody);

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    throw new Error("Official resource did not return valid JSON");
  }

  const envelope = EnvelopeSchema.parse(payload);
  const rawUpdatedAt = (payload as Record<string, unknown>).updated_date;
  const updatedAt =
    typeof rawUpdatedAt === "string" &&
    z.iso.datetime({ offset: true }).safeParse(rawUpdatedAt).success
      ? rawUpdatedAt
      : undefined;

  if (envelope.total !== envelope.records.length) {
    console.warn(
      `Warning: envelope total ${envelope.total} differs from returned records ${envelope.records.length}`,
    );
  }

  const rows: NormalizedRow[] = [];
  let rejected = 0;
  for (const record of envelope.records) {
    const result = normalizeRow(record);
    if (!result.ok) {
      rejected += 1;
      reject(result.reason, result.detail);
      continue;
    }
    if (result.row.state.trim().toLowerCase() === "maharashtra") rows.push(result.row);
  }

  rows.sort(compareRows);

  const uniqueRows = new Map<string, NormalizedRow>();
  let duplicateRows = 0;
  for (const row of rows) {
    const key = JSON.stringify([
      row.state,
      row.district,
      row.market,
      row.commodity,
      row.variety,
      row.grade,
      row.date,
      row.minPaise,
      row.modalPaise,
      row.maxPaise,
    ]);
    if (uniqueRows.has(key)) {
      duplicateRows += 1;
      continue;
    }
    uniqueRows.set(key, row);
  }
  const observationKeys = new Set<string>();
  const acceptedRows: NormalizedRow[] = [];
  for (const row of uniqueRows.values()) {
    const key = JSON.stringify([
      row.state,
      row.district,
      row.market,
      row.commodity,
      row.variety,
      row.grade,
      row.date,
    ]);
    if (observationKeys.has(key)) {
      rejected += 1;
      reject(
        "duplicate_observation",
        `${row.state}/${row.district}/${row.market}/${row.commodity}/${row.variety}/${row.grade}/${row.date}`,
      );
      continue;
    }
    observationKeys.add(key);
    acceptedRows.push(row);
  }

  const capturedAt = new Date().toISOString();
  const markets = new Map<string, Market>();
  const commodities = new Map<string, Commodity>();
  const observations: PriceObservation[] = [];

  for (const row of acceptedRows) {
    const marketKey = JSON.stringify([row.state, row.district, row.market]);
    let marketId = markets.get(marketKey)?.id;
    if (marketId === undefined) {
      marketId = stableId(
        "mkt",
        marketKey,
        `${row.state}-${row.district}-${row.market}`,
      );
      markets.set(marketKey, {
        id: marketId,
        name: row.market,
        district: row.district,
        state: row.state,
      });
    }

    const commodityKey = JSON.stringify([row.commodity, row.variety]);
    let commodityId = commodities.get(commodityKey)?.id;
    if (commodityId === undefined) {
      commodityId = stableId(
        "cmd",
        commodityKey,
        `${row.commodity}-${row.variety}`,
      );
      commodities.set(commodityKey, {
        id: commodityId,
        name: row.commodity,
        variety: row.variety,
        unit: "quintal",
      });
    }

    const observationKey = JSON.stringify([
      row.state,
      row.district,
      row.market,
      row.commodity,
      row.variety,
      row.grade,
      row.date,
      row.minPaise,
      row.modalPaise,
      row.maxPaise,
    ]);

    observations.push({
      id: `obs-${sha256(observationKey).slice(0, 20)}`,
      marketId,
      commodityId,
      date: row.date,
      grade: row.grade,
      minPaisePerQtl: row.minPaise,
      modalPaisePerQtl: row.modalPaise,
      maxPaisePerQtl: row.maxPaise,
      sourceId: SOURCE_ID,
    });
  }

  const source: SourceRef = {
    id: SOURCE_ID,
    publisher: PUBLISHER,
    dataset: DATASET,
    url: RESOURCE_URL,
    capturedAt,
    ...(updatedAt === undefined ? {} : { publishedOrUpdatedAt: updatedAt }),
    method: "official_api",
    hash: rawHash,
  };

  const marketList = [...markets.values()].sort((a, b) =>
    compareText(a.id, b.id),
  );
  const commodityList = [...commodities.values()].sort((a, b) =>
    compareText(a.id, b.id),
  );
  observations.sort(
    (a, b) =>
      compareText(a.date, b.date) ||
      compareText(a.marketId, b.marketId) ||
      compareText(a.commodityId, b.commodityId) ||
      compareText(a.grade, b.grade) ||
      compareText(a.id, b.id),
  );

  const candidate = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    metadata: {
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      capturedAt,
      ...(updatedAt === undefined ? {} : { sourceUpdatedAt: updatedAt }),
      sha256: "0".repeat(64),
      rowCount: observations.length,
      marketCount: marketList.length,
      commodityCount: commodityList.length,
    },
    markets: marketList,
    commodities: commodityList,
    priceObservations: observations,
    sources: [source],
  };

  const firstPass = MarketSnapshotSchema.safeParse(candidate);
  if (!firstPass.success) {
    console.error("Snapshot validation failed:");
    console.error(JSON.stringify(firstPass.error.issues, null, 2));
    throw new Error("Refusing to write an invalid snapshot");
  }

  const hashInput = {
    ...firstPass.data,
    metadata: { ...firstPass.data.metadata, sha256: undefined },
  };
  const snapshotHash = sha256(canonicalize(hashInput));
  const snapshot: MarketSnapshot = {
    ...firstPass.data,
    metadata: { ...firstPass.data.metadata, sha256: snapshotHash },
  };

  const finalPass = MarketSnapshotSchema.safeParse(snapshot);
  if (!finalPass.success) {
    console.error("Snapshot validation failed after hashing:");
    console.error(JSON.stringify(finalPass.error.issues, null, 2));
    throw new Error("Refusing to write an invalid snapshot");
  }

  await mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  await writeFile(OUTPUT_PATH, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");

  console.log(`Source URL: ${RESOURCE_URL}`);
  console.log(`Dataset: ${DATASET}`);
  console.log(`Fetched rows: ${envelope.records.length}`);
  console.log(`Accepted observations: ${observations.length}`);
  console.log(
    `Filtered rows: ${rejected + duplicateRows} (rejected ${rejected}, duplicates ${duplicateRows})`,
  );
  for (const [reason, count] of [...rejectionCounts.entries()].sort()) {
    console.log(`  ${reason}: ${count}`);
    for (const example of rejectionExamples.get(reason) ?? []) {
      console.log(`    e.g. ${example}`);
    }
  }
  console.log(
    `Markets: ${marketList.length}, commodities: ${commodityList.length}`,
  );
  console.log(`Source updated: ${updatedAt ?? "unknown"}`);
  console.log(`Source SHA-256: ${rawHash}`);
  console.log(`Snapshot SHA-256: ${snapshotHash}`);
  console.log(`Wrote: ${OUTPUT_PATH}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
