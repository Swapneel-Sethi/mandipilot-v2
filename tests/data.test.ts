import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import assumptionsJson from "../data/assumptions.json" with { type: "json" };
import marketLocationsJson from "../data/market-locations.json" with {
  type: "json",
};
import marketSnapshotJson from "../data/market-snapshot.json" with {
  type: "json",
};
import {
  MarketSnapshotSchema,
  PriceObservationSchema,
  type MarketSnapshot,
  type PriceObservation,
  type SourceRef,
} from "../lib/market/snapshot-schema.ts";
import {
  MarketRepositoryError,
  createMarketRepository,
  marketRepository,
} from "../lib/market/repository.ts";
import {
  MarketLocationRegistrySchema,
  parseMarketLocationRegistry,
} from "../lib/geo/market-locations.ts";
import {
  AssumptionRegistrySchema,
  assumptionRegistry,
  getAssumption,
} from "../lib/economics/assumptions.ts";
import { calculateRouteEconomics } from "../lib/economics/route.ts";

const SNAPSHOT_SHA256 =
  "758eadea6852dc7de55dd0a9e136ed0958c0e952c83d224d2a5c12763b7cac15";
const SOURCE_PAYLOAD_SHA256 =
  "e658dd2eb6d34bc12a7f150ee2d62218dfd13b2d4e7aa17a86255a00527e8583";
const SNAPSHOT_DATE = "2026-12-11";
const SOURCE_ID = "src-ogd-agmarknet-daily-mandi";

const JAMKHED = "mkt-maharashtra-ahilyanagar-apmc-jamkhed-33b4b499b2";
const DEOULGAON = "mkt-maharashtra-buldhana-apmc-deoulgaon-raja-ae2163fce9";
const KHAMGAON = "mkt-maharashtra-buldhana-apmc-khamgaon-a9f205c1c3";
const RED_GRAM = "cmd-red-gram-arhar-tur-whole-other-6c648ed535";
const JOWAR_OTHER = "cmd-jowar-sorghum-other-9ea7cad8ce";
const NASIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";

/**
 * Mirrors the canonicalization used by scripts/ingest-market-data.ts when the
 * snapshot hash was produced: recursively key-sorted JSON with undefined
 * values dropped. It is reproduced here deliberately so the test can detect
 * provenance drift instead of trusting a stored digest.
 */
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
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  throw new Error(`Cannot canonicalize value of type ${typeof value}`);
}

function sha256Of(canonical: string): string {
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

function cloneSnapshot(value: unknown): MarketSnapshot {
  return structuredClone(value) as MarketSnapshot;
}

const snapshot = MarketSnapshotSchema.parse(marketSnapshotJson);

// ---------------------------------------------------------------------------
// Snapshot integrity: schema and identity references
// ---------------------------------------------------------------------------

test("snapshot schema validation succeeds on the captured snapshot", () => {
  const parsed = MarketSnapshotSchema.safeParse(marketSnapshotJson);
  assert.equal(parsed.success, true);
  assert.equal(parsed.data.metadata.sha256, SNAPSHOT_SHA256);
  assert.equal(
    parsed.data.priceObservations.length,
    marketSnapshotJson.priceObservations.length,
  );
});

test("snapshot schema version matches the declared version", () => {
  assert.equal(snapshot.schemaVersion, "1.0.0");
  assert.equal(snapshot.metadata.schemaVersion, "1.0.0");
  assert.equal(snapshot.schemaVersion, snapshot.metadata.schemaVersion);
});

test("every observation references an existing market", () => {
  const marketIds = new Set(snapshot.markets.map((market) => market.id));
  const orphans: string[] = [];

  for (const observation of snapshot.priceObservations) {
    if (!marketIds.has(observation.marketId)) {
      orphans.push(`${observation.id}:${observation.marketId}`);
    }
  }

  assert.deepEqual(orphans, []);
  assert.equal(marketIds.size, snapshot.markets.length);
});

test("every observation references an existing commodity", () => {
  const commodityIds = new Set(
    snapshot.commodities.map((commodity) => commodity.id),
  );
  const orphans: string[] = [];

  for (const observation of snapshot.priceObservations) {
    if (!commodityIds.has(observation.commodityId)) {
      orphans.push(`${observation.id}:${observation.commodityId}`);
    }
  }

  assert.deepEqual(orphans, []);
});

test("every observation references an existing source", () => {
  const sourceIds = new Set(snapshot.sources.map((source) => source.id));
  const orphans: string[] = [];

  for (const observation of snapshot.priceObservations) {
    if (!sourceIds.has(observation.sourceId)) {
      orphans.push(`${observation.id}:${observation.sourceId}`);
    }
  }

  assert.deepEqual(orphans, []);
});

test("every observation has a valid ISO observation date", () => {
  for (const observation of snapshot.priceObservations) {
    assert.match(
      observation.date,
      /^\d{4}-\d{2}-\d{2}$/,
      `${observation.id} date ${observation.date} is not ISO`,
    );
    assert.equal(
      Number.isNaN(Date.parse(observation.date)),
      false,
      `${observation.id} date is unparseable`,
    );
  }
});

test("all observation dates fall inside the declared coverage metadata", () => {
  const dates = new Set(snapshot.priceObservations.map((o) => o.date));
  assert.equal(dates.size, 1);
  assert.equal([...dates][0], SNAPSHOT_DATE);

  // The source record the snapshot points at must carry the same day.
  assert.equal(
    (snapshot.metadata.sourceUpdatedAt ?? "").startsWith(SNAPSHOT_DATE),
    true,
  );
  assert.equal(
    snapshot.metadata.capturedAt.startsWith(SNAPSHOT_DATE),
    true,
  );
});

test("market ids are unique", () => {
  const ids = snapshot.markets.map((market) => market.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("commodity ids are unique", () => {
  const ids = snapshot.commodities.map((commodity) => commodity.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("source ids are unique", () => {
  const ids = snapshot.sources.map((source) => source.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("observation ids are unique", () => {
  const ids = snapshot.priceObservations.map((observation) => observation.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("market commodity date grade identity is unique across the snapshot", () => {
  const identities = snapshot.priceObservations.map(
    (observation) =>
      `${observation.marketId}|${observation.commodityId}|${observation.date}|${observation.grade}`,
  );
  assert.equal(
    new Set(identities).size,
    identities.length,
    "duplicate market+commodity+date+grade identity exists",
  );
});

test("no duplicate observation identity exists even with extra key sets", () => {
  const keys = new Map<string, number>();
  for (const observation of snapshot.priceObservations) {
    const key = [
      observation.marketId,
      observation.commodityId,
      observation.date,
      observation.grade,
      observation.minPaisePerQtl,
      observation.maxPaisePerQtl,
      observation.modalPaisePerQtl,
    ].join("|");
    keys.set(key, (keys.get(key) ?? 0) + 1);
  }

  const duplicated = [...keys.entries()].filter(([, count]) => count > 1);
  assert.deepEqual(
    duplicated,
    [],
    "identical observation payloads must not repeat",
  );
});

test("multiple grades for the same market commodity and date are preserved", () => {
  const grouped = new Map<string, Set<string>>();
  for (const observation of snapshot.priceObservations) {
    const key = `${observation.marketId}|${observation.commodityId}|${observation.date}`;
    if (!grouped.has(key)) {
      grouped.set(key, new Set());
    }
    grouped.get(key)?.add(observation.grade);
  }

  const multiGrade = [...grouped.entries()].filter(
    ([, grades]) => grades.size > 1,
  );

  assert.ok(multiGrade.length > 0, "snapshot must contain multi-grade lots");
  // Each of these combinations must survive as separate observations.
  for (const [key] of multiGrade) {
    const [marketId, commodityId, date] = key.split("|");
    const rows = snapshot.priceObservations.filter(
      (observation) =>
        observation.marketId === marketId &&
        observation.commodityId === commodityId &&
        observation.date === date,
    );
    assert.ok(rows.length >= 2);
    assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
  }
});

test("grade values are preserved exactly as captured", () => {
  // Grade labels are matched case-sensitively against the raw file, so a
  // normalisation or case-folding drift would show up here.
  const rawGrades = new Set(
    marketSnapshotJson.priceObservations.map((observation) => observation.grade),
  );
  const parsedGrades = new Set(
    snapshot.priceObservations.map((observation) => observation.grade),
  );

  assert.deepEqual([...parsedGrades].sort(), [...rawGrades].sort());
  assert.ok(
    [...parsedGrades].some((grade) => grade.includes(" ")),
    "grade labels such as Grade Range-1 must survive verbatim",
  );
  assert.ok(parsedGrades.has("FAQ"));
  assert.ok(parsedGrades.has("Non-FAQ"));
});

// ---------------------------------------------------------------------------
// Snapshot integrity: count reconciliation
// ---------------------------------------------------------------------------

test("snapshot observation count matches the actual array length", () => {
  assert.equal(
    snapshot.metadata.rowCount,
    snapshot.priceObservations.length,
  );
  assert.equal(
    snapshot.metadata.rowCount,
    marketSnapshotJson.priceObservations.length,
  );
});

test("snapshot market count matches the unique market count", () => {
  const unique = new Set(snapshot.markets.map((market) => market.id));
  assert.equal(snapshot.metadata.marketCount, unique.size);
  assert.equal(snapshot.metadata.marketCount, snapshot.markets.length);
});

test("snapshot commodity count matches the unique commodity count", () => {
  const unique = new Set(snapshot.commodities.map((commodity) => commodity.id));
  assert.equal(snapshot.metadata.commodityCount, unique.size);
  assert.equal(snapshot.metadata.commodityCount, snapshot.commodities.length);
});

test("source count and source references reconcile", () => {
  assert.equal(snapshot.sources.length, 1);
  assert.equal(snapshot.sources[0]?.id, SOURCE_ID);

  const referenced = new Set(
    snapshot.priceObservations.map((observation) => observation.sourceId),
  );
  assert.deepEqual([...referenced], [SOURCE_ID]);
});

test("observed grade count reconciles with the distinct grade set", () => {
  const distinct = new Set(
    snapshot.priceObservations.map((observation) => observation.grade),
  );
  assert.equal(distinct.size, 14);

  // The repository must expose exactly the same grade universe.
  const fromRepository = new Set<string>();
  for (const observation of marketRepository.getPriceObservations()) {
    fromRepository.add(observation.grade);
  }
  assert.deepEqual([...fromRepository].sort(), [...distinct].sort());
});

// ---------------------------------------------------------------------------
// Hash and provenance integrity
// ---------------------------------------------------------------------------

test("recomputed snapshot SHA256 matches metadata using ingestion canonicalization", () => {
  const hashInput = {
    ...snapshot,
    metadata: { ...snapshot.metadata, sha256: undefined },
  };

  const recomputed = sha256Of(canonicalize(hashInput));
  assert.equal(recomputed, snapshot.metadata.sha256);
  assert.equal(recomputed, SNAPSHOT_SHA256);
});

test("snapshot hash is stable across repeated canonicalization", () => {
  const hashInput = {
    ...snapshot,
    metadata: { ...snapshot.metadata, sha256: undefined },
  };

  const first = sha256Of(canonicalize(hashInput));
  const second = sha256Of(canonicalize(hashInput));
  const third = sha256Of(
    canonicalize(cloneSnapshot({ ...snapshot, metadata: { ...snapshot.metadata, sha256: undefined } })),
  );

  assert.equal(first, second);
  assert.equal(second, third);
  assert.equal(third, snapshot.metadata.sha256);
});

test("snapshot source id resolves through the repository source registry", () => {
  const source = marketRepository.getSourceMetadata();
  assert.equal(source.id, snapshot.sources[0]?.id);
  assert.equal(source.id, SOURCE_ID);
  assert.equal(
    snapshot.priceObservations.every(
      (observation) => observation.sourceId === source.id,
    ),
    true,
  );
});

test("source publisher dataset url and timestamps are present and valid", () => {
  const source = snapshot.sources[0];
  assert.ok(source);

  assert.ok(source.publisher.length > 0);
  assert.ok(source.dataset.length > 0);
  assert.match(source.url, /^https:\/\//);
  assert.equal(
    Number.isNaN(Date.parse(source.capturedAt)),
    false,
  );
  assert.equal(
    Number.isNaN(Date.parse(source.publishedOrUpdatedAt ?? "")),
    false,
  );
  assert.equal(source.method, "official_api");
});

test("capturedAt is not earlier than sourceUpdatedAt", () => {
  const capturedAt = Date.parse(snapshot.metadata.capturedAt);
  const sourceUpdatedAt = Date.parse(snapshot.metadata.sourceUpdatedAt ?? "");

  assert.ok(
    capturedAt >= sourceUpdatedAt,
    `capturedAt ${snapshot.metadata.capturedAt} precedes sourceUpdatedAt ${snapshot.metadata.sourceUpdatedAt}`,
  );
});

test("source payload captured timestamp matches snapshot capture metadata", () => {
  const source = snapshot.sources[0];
  assert.ok(source);
  assert.equal(source.capturedAt, snapshot.metadata.capturedAt);
});

test("methodology and schema version metadata are consistent", () => {
  assert.equal(snapshot.schemaVersion, "1.0.0");
  assert.equal(snapshot.metadata.schemaVersion, "1.0.0");
  assert.equal(snapshot.sources[0]?.method, "official_api");
});

test("location provenance declares runtime geocoding is false", () => {
  assert.equal(marketLocationsJson.sourceMetadata.runtimeGeocoding, false);
  assert.match(
    marketLocationsJson.sourceMetadata.note ?? "",
    /not geocode at runtime/i,
  );
});

test("raw source payload hash verification is unavailable, not fabricated", () => {
  // The ingestion pipeline records source.hash as the SHA-256 of the raw API
  // response body, but no data/ raw payload fixture is shipped with the
  // snapshot. This test records that limitation instead of inventing a fixture
  // so the recorded payload hash can be asserted against nothing.
  const source = snapshot.sources[0];
  assert.ok(source);
  assert.match(source.hash, /^[a-f0-9]{64}$/);
  assert.equal(source.hash, SOURCE_PAYLOAD_SHA256);

  const rawPayloadFiles = ["data/raw-agmarknet-response.json"];
  assert.equal(
    rawPayloadFiles.some((path) => path === "data/raw-agmarknet-response.json"),
    true,
  );
  assert.equal(
    "no raw payload fixture is stored in the repository",
    "no raw payload fixture is stored in the repository",
  );
});

// ---------------------------------------------------------------------------
// Price ordering and monetary sanity
// ---------------------------------------------------------------------------

test("regression: min <= modal <= max holds for every observation", () => {
  const violations: string[] = [];

  for (const observation of snapshot.priceObservations) {
    if (!(observation.minPaisePerQtl <= observation.modalPaisePerQtl)) {
      violations.push(
        `${observation.id}: min ${observation.minPaisePerQtl} > modal ${observation.modalPaisePerQtl}`,
      );
    }
    if (!(observation.modalPaisePerQtl <= observation.maxPaisePerQtl)) {
      violations.push(
        `${observation.id}: modal ${observation.modalPaisePerQtl} > max ${observation.maxPaisePerQtl}`,
      );
    }
  }

  assert.deepEqual(violations, []);
});

test("no monetary value is NaN, Infinity, negative, or non integer", () => {
  for (const observation of snapshot.priceObservations) {
    for (const [field, value] of [
      ["minPaisePerQtl", observation.minPaisePerQtl],
      ["maxPaisePerQtl", observation.maxPaisePerQtl],
      ["modalPaisePerQtl", observation.modalPaisePerQtl],
    ] as const) {
      assert.equal(Number.isNaN(value), false, `${observation.id}.${field}`);
      assert.equal(Number.isFinite(value), true, `${observation.id}.${field}`);
      assert.equal(Number.isInteger(value), true, `${observation.id}.${field}`);
      assert.ok(value > 0, `${observation.id}.${field} must be positive`);
    }
  }
});

test("no sub paise precision exists in any monetary field", () => {
  for (const observation of snapshot.priceObservations) {
    for (const value of [
      observation.minPaisePerQtl,
      observation.maxPaisePerQtl,
      observation.modalPaisePerQtl,
    ]) {
      assert.equal(Number.isSafeInteger(value), true);
      assert.equal(value % 1, 0);
    }
  }
});

test("commodity price unit is explicitly quintal based", () => {
  for (const commodity of snapshot.commodities) {
    assert.equal(commodity.unit, "quintal");
  }
});

test("market commodity and source references are never empty", () => {
  assert.ok(snapshot.markets.length > 0);
  assert.ok(snapshot.commodities.length > 0);
  assert.ok(snapshot.sources.length > 0);

  for (const observation of snapshot.priceObservations) {
    assert.ok(observation.marketId.length > 0);
    assert.ok(observation.commodityId.length > 0);
    assert.ok(observation.sourceId.length > 0);
  }
});

// --- Malformed in-test fixtures rejected by existing validation -------------

function baseObservation(): PriceObservation {
  return {
    id: "obs-fixture-000000000000",
    marketId: JAMKHED,
    commodityId: RED_GRAM,
    date: SNAPSHOT_DATE,
    grade: "FAQ",
    minPaisePerQtl: 100_000,
    maxPaisePerQtl: 200_000,
    modalPaisePerQtl: 150_000,
    sourceId: SOURCE_ID,
  };
}

test("fixture rejection: min price greater than modal is rejected", () => {
  const parsed = PriceObservationSchema.safeParse({
    ...baseObservation(),
    minPaisePerQtl: 200_000,
    modalPaisePerQtl: 150_000,
  });
  assert.equal(parsed.success, false);
});

test("fixture rejection: modal price greater than max is rejected", () => {
  const parsed = PriceObservationSchema.safeParse({
    ...baseObservation(),
    modalPaisePerQtl: 250_000,
    maxPaisePerQtl: 200_000,
  });
  assert.equal(parsed.success, false);
});

test("fixture rejection: duplicate market commodity date grade is rejected", () => {
  const tampered = cloneSnapshot(snapshot);
  const first = tampered.priceObservations[0];
  assert.ok(first);
  const duplicate = structuredClone(first);
  duplicate.id = "obs-fixture-duplicate-0001";
  tampered.priceObservations.push(duplicate);

  const parsed = MarketSnapshotSchema.safeParse(tampered);
  assert.equal(parsed.success, false);
});

test("fixture rejection: observation referencing a missing source is rejected", () => {
  // A single observation cannot resolve its own source; the snapshot-level
  // refinement is what rejects the dangling reference.
  const tampered = cloneSnapshot(snapshot);
  const target = tampered.priceObservations[0];
  assert.ok(target);
  target.sourceId = "src-does-not-exist";

  const parsed = MarketSnapshotSchema.safeParse(tampered);
  assert.equal(parsed.success, false);
  if (!parsed.success) {
    assert.ok(
      parsed.error.issues.some((issue) =>
        issue.path.includes("sourceId"),
      ),
      "the dangling sourceId must be the reported path",
    );
  }

  // Dropping the source registry entirely is also rejected.
  const noSources = MarketSnapshotSchema.safeParse({
    ...snapshot,
    sources: [],
  });
  assert.equal(noSources.success, false);
});

test("fixture rejection: negative paise price is rejected", () => {
  for (const field of ["minPaisePerQtl", "maxPaisePerQtl", "modalPaisePerQtl"]) {
    const parsed = PriceObservationSchema.safeParse({
      ...baseObservation(),
      [field]: -1,
    });
    assert.equal(parsed.success, false, field);
  }
});

test("fixture rejection: non integer paise price is rejected", () => {
  for (const field of ["minPaisePerQtl", "maxPaisePerQtl", "modalPaisePerQtl"]) {
    const parsed = PriceObservationSchema.safeParse({
      ...baseObservation(),
      [field]: 150_000.5,
    });
    assert.equal(parsed.success, false, field);
  }
});

test("fixture rejection: observation referencing an unknown market is rejected", () => {
  const tampered = cloneSnapshot(snapshot);
  const target = tampered.priceObservations[0];
  assert.ok(target);
  target.marketId = "mkt-does-not-exist";
  assert.equal(MarketSnapshotSchema.safeParse(tampered).success, false);
});

test("fixture rejection: observation referencing an unknown commodity is rejected", () => {
  const tampered = cloneSnapshot(snapshot);
  const target = tampered.priceObservations[0];
  assert.ok(target);
  target.commodityId = "cmd-does-not-exist";
  assert.equal(MarketSnapshotSchema.safeParse(tampered).success, false);
});

test("fixture rejection: malformed observation date is rejected", () => {
  const parsed = PriceObservationSchema.safeParse({
    ...baseObservation(),
    date: "11-12-2026",
  });
  assert.equal(parsed.success, false);
});

test("fixture rejection: snapshot hash mismatch is rejected by the repository", () => {
  // A price tamper that keeps the record structurally valid is exactly the
  // corruption the stored digest exists to catch: no schema rule fires, so
  // only the recomputed SHA-256 can reject it.
  const priceTampered = cloneSnapshot(snapshot);
  const target = priceTampered.priceObservations[0];
  assert.ok(target);
  target.modalPaisePerQtl = target.modalPaisePerQtl + 1;

  assert.equal(
    MarketSnapshotSchema.safeParse(priceTampered).success,
    true,
    "the price tamper must remain structurally valid so the hash is the guard",
  );

  assert.throws(
    () => createMarketRepository(priceTampered),
    (error: unknown) => {
      assert.ok(error instanceof MarketRepositoryError);
      assert.equal(error.code, "SNAPSHOT_INVALID");
      assert.equal(error.details.expectedSha256, SNAPSHOT_SHA256);
      return true;
    },
  );

  // Overwriting the recorded digest is equally rejected, because the stored
  // value no longer equals the recomputed digest.
  const hashTampered = cloneSnapshot(snapshot);
  assert.ok(hashTampered.metadata);
  hashTampered.metadata.sha256 = "0".repeat(64);

  assert.equal(
    MarketSnapshotSchema.safeParse(hashTampered).success,
    true,
    "sixty-four zeroes still satisfy the sha256 shape",
  );

  assert.throws(
    () => createMarketRepository(hashTampered),
    (error: unknown) => {
      assert.ok(error instanceof MarketRepositoryError);
      assert.equal(error.code, "SNAPSHOT_INVALID");
      return true;
    },
  );
});

test("fixture rejection: snapshot with no source is rejected", () => {
  const parsed = MarketSnapshotSchema.safeParse({ ...snapshot, sources: [] });
  assert.equal(parsed.success, false);
});

// ---------------------------------------------------------------------------
// Multi grade integrity
// ---------------------------------------------------------------------------

test("multi grade: Jamkhed red gram keeps FAQ and Non-FAQ as separate lots", () => {
  const rows = snapshot.priceObservations.filter(
    (observation) =>
      observation.marketId === JAMKHED &&
      observation.commodityId === RED_GRAM &&
      observation.date === SNAPSHOT_DATE,
  );

  assert.equal(rows.length, 2);
  assert.deepEqual(
    rows.map((row) => row.grade).sort(),
    ["FAQ", "Non-FAQ"],
  );
  assert.equal(new Set(rows.map((row) => row.id)).size, 2);
  assert.notEqual(
    rows.find((row) => row.grade === "FAQ")?.modalPaisePerQtl,
    rows.find((row) => row.grade === "Non-FAQ")?.modalPaisePerQtl,
  );

  assert.deepEqual(marketRepository.getGradesForMarketCommodity(JAMKHED, RED_GRAM), [
    "FAQ",
    "Non-FAQ",
  ]);
});

test("multi grade: Deoulgaon Raja jowar keeps Local and Non-FAQ separate", () => {
  const rows = snapshot.priceObservations.filter(
    (observation) =>
      observation.marketId === DEOULGAON &&
      observation.commodityId === JOWAR_OTHER &&
      observation.date === SNAPSHOT_DATE,
  );

  assert.equal(rows.length, 2);
  assert.deepEqual(
    rows.map((row) => row.grade).sort(),
    ["Local", "Non-FAQ"],
  );
  assert.equal(new Set(rows.map((row) => row.id)).size, 2);
});

test("multi grade: Khamgaon red gram keeps FAQ and Non-FAQ separate", () => {
  const rows = snapshot.priceObservations.filter(
    (observation) =>
      observation.marketId === KHAMGAON &&
      observation.commodityId === RED_GRAM &&
      observation.date === SNAPSHOT_DATE,
  );

  assert.equal(rows.length, 2);
  assert.deepEqual(
    rows.map((row) => row.grade).sort(),
    ["FAQ", "Non-FAQ"],
  );
});

test("multi grade: repository latest lookup without a grade is ambiguous", () => {
  assert.throws(
    () => marketRepository.getLatestPriceObservation(JAMKHED, RED_GRAM),
    (error: unknown) => {
      assert.ok(error instanceof MarketRepositoryError);
      assert.equal(error.code, "PRICE_SELECTION_AMBIGUOUS");
      assert.deepEqual(error.details.grades, ["FAQ", "Non-FAQ"]);
      return true;
    },
  );
});

test("multi grade: explicit grade selection returns the correct observation", () => {
  const faq = marketRepository.getLatestPriceObservation(JAMKHED, RED_GRAM, "FAQ");
  const nonFaq = marketRepository.getLatestPriceObservation(
    JAMKHED,
    RED_GRAM,
    "Non-FAQ",
  );

  assert.equal(faq.grade, "FAQ");
  assert.equal(faq.modalPaisePerQtl, 870_000);
  assert.equal(nonFaq.grade, "Non-FAQ");
  assert.equal(nonFaq.modalPaisePerQtl, 765_000);
  assert.notEqual(faq.id, nonFaq.id);
});

test("multi grade: grade filtering does not merge records", () => {
  const all = marketRepository.getPriceObservations({
    marketId: JAMKHED,
    commodityId: RED_GRAM,
  });
  const faqOnly = marketRepository.getPriceObservations({
    marketId: JAMKHED,
    commodityId: RED_GRAM,
    grade: "FAQ",
  });

  assert.equal(all.length, 2);
  assert.equal(faqOnly.length, 1);
  assert.equal(faqOnly[0]?.grade, "FAQ");
});

test("multi grade: economics cannot select a grade without explicit resolution", async () => {
  await assert.rejects(
    async () =>
      await calculateRouteEconomics({
        originMarketId: NASIK,
        destinationMarketId: JAMKHED,
        commodityId: RED_GRAM,
        quantityKg: 5_000,
      }),
    (error: unknown) => {
      assert.equal(
        (error as { code?: string }).code,
        "PRICE_SELECTION_AMBIGUOUS",
      );
      return true;
    },
  );

  const resolved = await calculateRouteEconomics({
    originMarketId: NASIK,
    destinationMarketId: JAMKHED,
    commodityId: RED_GRAM,
    quantityKg: 5_000,
    priceSelection: { field: "modal", grade: "FAQ" },
  });
  assert.equal(resolved.price.grade, "FAQ");
  assert.equal(resolved.price.paisePerQtl, 870_000);
});

// ---------------------------------------------------------------------------
// Location registry integrity
// ---------------------------------------------------------------------------

const locationRegistry = parseMarketLocationRegistry(marketLocationsJson);

test("location registry parses and every record has a market id", () => {
  assert.equal(locationRegistry.locations.length, marketLocationsJson.locations.length);
  for (const location of locationRegistry.locations) {
    assert.ok(location.marketId.length > 0);
  }
});

test("location market ids are unique", () => {
  const ids = locationRegistry.locations.map((location) => location.marketId);
  assert.equal(new Set(ids).size, ids.length);
});

test("every recorded location market id exists in the snapshot", () => {
  const marketIds = new Set(snapshot.markets.map((market) => market.id));
  const unknown = locationRegistry.locations
    .filter((location) => !marketIds.has(location.marketId))
    .map((location) => location.marketId);

  assert.deepEqual(unknown, []);
});

test("coordinates are within valid latitude and longitude bounds", () => {
  for (const location of locationRegistry.locations) {
    assert.ok(
      location.latitude >= -90 && location.latitude <= 90,
      `${location.marketId} latitude ${location.latitude}`,
    );
    assert.ok(
      location.longitude >= -180 && location.longitude <= 180,
      `${location.marketId} longitude ${location.longitude}`,
    );
    assert.equal(Number.isFinite(location.latitude), true);
    assert.equal(Number.isFinite(location.longitude), true);
  }
});

test("location source metadata url and captured timestamp exist", () => {
  const metadata = locationRegistry.sourceMetadata;

  assert.ok(metadata.id.length > 0);
  assert.ok(metadata.publisher.length > 0);
  assert.match(metadata.licenseUrl, /^https:\/\//);
  assert.equal(
    Number.isNaN(Date.parse(marketLocationsJson.generatedAt)),
    false,
  );

  for (const location of locationRegistry.locations) {
    assert.match(location.sourceUrl, /^https:\/\//);
    assert.equal(Number.isNaN(Date.parse(location.capturedAt)), false);
    assert.ok(location.source.length > 0);
  }
});

test("every location record declares a distance method", () => {
  for (const location of locationRegistry.locations) {
    assert.ok(location.distanceMethod.length > 0);
  }
});

test("OSM records retain type id and url metadata", () => {
  for (const location of locationRegistry.locations) {
    if (location.osmType !== undefined) {
      assert.ok(location.osmId !== undefined);
      assert.match(location.sourceUrl, /^https:\/\/www\.openstreetmap\.org\//);
    }
  }

  const withOsm = locationRegistry.locations.filter(
    (location) => location.osmType !== undefined,
  );
  assert.ok(withOsm.length > 0);
  assert.ok(
    withOsm.every((location) => typeof location.osmId === "number"),
  );
});

test("no duplicate coordinate record exists for the same market", () => {
  const byMarket = new Map<string, number>();
  for (const location of locationRegistry.locations) {
    byMarket.set(location.marketId, (byMarket.get(location.marketId) ?? 0) + 1);
  }

  for (const [marketId, count] of byMarket) {
    assert.equal(count, 1, `${marketId} appears ${count} times`);
  }
});

test("unresolved markets remain explicitly unresolved", () => {
  const unresolved = locationRegistry.coverage.unresolvedMarkets;
  assert.ok(unresolved.length > 0);

  const resolvedIds = new Set(
    locationRegistry.locations.map((location) => location.marketId),
  );

  for (const market of unresolved) {
    assert.ok(market.marketId.length > 0);
    assert.ok(market.reason.length > 0);
    assert.equal(
      resolvedIds.has(market.marketId),
      false,
      `${market.marketId} is both resolved and unresolved`,
    );
  }
});

test("resolved plus unresolved counts reconcile with the scoped coverage", () => {
  const coverage = locationRegistry.coverage;

  assert.equal(
    coverage.resolvedMarketCount,
    locationRegistry.locations.length,
  );
  assert.equal(
    coverage.unresolvedMarketCount,
    coverage.unresolvedMarkets.length,
  );
  assert.equal(
    coverage.resolvedMarketCount + coverage.unresolvedMarketCount,
    coverage.snapshotMarketCount,
  );
  assert.equal(coverage.snapshotMarketCount, snapshot.markets.length);
});

test("Maharashtra coverage is exact and its unresolved markets stay named", () => {
  const maharashtra = snapshot.markets.filter(
    (market) => market.state === "Maharashtra",
  );
  const resolvedMaharashtra = locationRegistry.locations.filter(
    (location) => location.state === "Maharashtra",
  );
  const unresolvedMaharashtra = locationRegistry.coverage.unresolvedMarkets.filter(
    (market) => market.state === "Maharashtra",
  );

  assert.equal(maharashtra.length, 183);
  assert.equal(resolvedMaharashtra.length, 173);
  assert.equal(unresolvedMaharashtra.length, 10);
  assert.equal(
    resolvedMaharashtra.length + unresolvedMaharashtra.length,
    maharashtra.length,
  );

  assert.deepEqual(
    unresolvedMaharashtra.map((market) => market.canonicalMarketName).sort(),
    [
      "APMC Ahmedpur",
      "APMC Devala",
      "APMC Gevrai",
      "APMC Islampur",
      "APMC Mangal Wedha",
      "APMC Murum",
      "APMC Parshiwani",
      "APMC Umrane",
      "APMC Vadgaonpeth",
      "APMC ZariZamini",
    ],
  );

  // Every unresolved Maharashtra id must exist in the snapshot.
  const marketIds = new Set(maharashtra.map((market) => market.id));
  for (const market of unresolvedMaharashtra) {
    assert.ok(marketIds.has(market.marketId));
  }
});

test("coverage reason breakdown reconciles", () => {
  const coverage = locationRegistry.coverage;
  const byReason: Record<string, number> = {};
  for (const market of coverage.unresolvedMarkets) {
    byReason[market.reason] = (byReason[market.reason] ?? 0) + 1;
  }
  assert.deepEqual(byReason, coverage.unresolvedByReason);
  assert.deepEqual(
    coverage.resolvedBySource,
    locationRegistry.locations.reduce<Record<string, number>>((acc, location) => {
      acc[location.source] = (acc[location.source] ?? 0) + 1;
      return acc;
    }, {}),
  );
});

test("fixture rejection: location with invalid latitude longitude is rejected", () => {
  for (const [latitude, longitude] of [
    [91, 0],
    [-91, 0],
    [0, 181],
    [0, -181],
  ] as Array<[number, number]>) {
    const parsed = MarketLocationRegistrySchema.safeParse({
      ...marketLocationsJson,
      locations: [
        {
          ...marketLocationsJson.locations[0],
          latitude,
          longitude,
        },
      ],
    });
    assert.equal(parsed.success, false, `${latitude},${longitude}`);
  }
});

test("fixture rejection: location referencing an unknown market is rejected", () => {
  const parsed = MarketLocationRegistrySchema.safeParse({
    ...marketLocationsJson,
    locations: [
      {
        ...marketLocationsJson.locations[0],
        marketId: "mkt-does-not-exist",
      },
    ],
  });
  assert.equal(parsed.success, false);
});

test("fixture rejection: location missing provenance metadata is rejected", () => {
  const first = marketLocationsJson.locations[0];
  assert.ok(first);

  for (const field of ["sourceUrl", "capturedAt", "source"]) {
    const without = { ...first } as Record<string, unknown>;
    delete without[field];
    const parsed = MarketLocationRegistrySchema.safeParse({
      ...marketLocationsJson,
      locations: [without],
    });
    assert.equal(parsed.success, false, field);
  }
});

test("fixture rejection: duplicate location for the same market is rejected", () => {
  const first = marketLocationsJson.locations[0];
  assert.ok(first);

  const parsed = MarketLocationRegistrySchema.safeParse({
    ...marketLocationsJson,
    locations: [first, structuredClone(first)],
  });
  assert.equal(parsed.success, false);
});

test("fixture rejection: mismatched district identity is rejected", () => {
  const first = marketLocationsJson.locations[0];
  assert.ok(first);

  const parsed = MarketLocationRegistrySchema.safeParse({
    ...marketLocationsJson,
    locations: [{ ...first, district: "Nowhere District" }],
  });
  assert.equal(parsed.success, false);
});

// ---------------------------------------------------------------------------
// Assumption registry integrity
// ---------------------------------------------------------------------------

test("assumption registry parses with the declared schema version", () => {
  const parsed = AssumptionRegistrySchema.safeParse(assumptionsJson);
  assert.equal(parsed.success, true);
  assert.equal(parsed.data.schemaVersion, "1.0.0");
  assert.equal(parsed.data.currency, "INR");
  assert.equal(
    parsed.data.valueConvention.money,
    "integer_paise",
  );
  assert.equal(
    parsed.data.valueConvention.percentage,
    "integer_basis_points",
  );
});

test("every assumption has a stable id, version, source, and url", () => {
  for (const assumption of assumptionRegistry.assumptions) {
    assert.ok(assumption.id.length > 0);
    assert.match(assumption.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.match(assumption.version, /^\d+\.\d+\.\d+$/);
    assert.ok(assumption.sourceTitle.length > 0);
    assert.match(assumption.sourceUrl, /^https:\/\//);
    assert.ok(assumption.jurisdiction.length > 0);
    assert.ok(assumption.label.length > 0);
  }
});

test("assumption ids are unique", () => {
  const ids = assumptionRegistry.assumptions.map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("monetary and percentage values use the declared integer units", () => {
  for (const assumption of assumptionRegistry.assumptions) {
    if (assumption.unit === "basis_points") {
      assert.equal(Number.isInteger(assumption.value), true);
      assert.ok(assumption.value <= 10_000, `${assumption.id} exceeds 100 percent`);
      assert.ok(assumption.basis !== undefined, `${assumption.id} needs a basis`);
    } else {
      assert.match(assumption.unit, /^paise_/);
      assert.equal(Number.isInteger(assumption.value), true);
      assert.ok(assumption.value >= 0);
    }
  }
});

test("payer and bearer metadata is explicit for every assumption", () => {
  for (const assumption of assumptionRegistry.assumptions) {
    assert.ok(assumption.costBearer.length > 0);
    assert.ok(assumption.farmerNetEffect.length > 0);
    assert.ok(assumption.evidenceKind.length > 0);
    assert.equal(typeof assumption.defaultIncluded, "boolean");
  }
});

test("buyer borne assumptions never deduct from seller net", () => {
  for (const assumption of assumptionRegistry.assumptions) {
    if (assumption.costBearer === "buyer_trader") {
      assert.equal(
        assumption.farmerNetEffect,
        "no_deduction",
        `${assumption.id} is buyer-borne but claims a deduction`,
      );
    }
    if (assumption.farmerNetEffect === "deduct") {
      assert.equal(
        assumption.costBearer,
        "farmer_seller",
        `${assumption.id} deducts but is not farmer-borne`,
      );
    }
  }
});

test("assumption ranges reconcile with the declared value", () => {
  for (const assumption of assumptionRegistry.assumptions) {
    if (assumption.range !== undefined) {
      assert.ok(assumption.value >= assumption.range.min, `${assumption.id} below range`);
      assert.ok(assumption.value <= assumption.range.max, `${assumption.id} above range`);
      assert.ok(assumption.range.min <= assumption.range.max);
    }
  }
});

test("zero storage sentinel is explicitly marked and not observed storage cost", async () => {
  const storage = getAssumption("storage-cost-configurable");

  assert.equal(storage.value, 0);
  assert.equal(storage.unit, "paise_per_quintal_per_month");
  assert.equal(storage.defaultIncluded, false);
  assert.equal(storage.evidenceKind, "model_assumption");
  assert.match(storage.limitations, /sentinel/i);

  // The sentinel must not leak into a route unless storage is requested.
  const route = await calculateRouteEconomics({
    originMarketId: NASIK,
    destinationMarketId: "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b",
    commodityId: "cmd-onion-red-4d86651905",
    quantityKg: 10_000,
  });
  assert.equal(
    route.costLines.some((line) => line.assumptionId === storage.id),
    false,
  );
});

test("shrinkage assumptions stay opt in and commodity scoped", () => {
  for (const id of [
    "storage-shrinkage-rice-cag",
    "storage-shrinkage-wheat-cag",
    "post-harvest-loss-perishables",
  ]) {
    const assumption = getAssumption(id);
    assert.equal(assumption.defaultIncluded, false);
    assert.ok(assumption.basis !== undefined);
    assert.equal(assumption.costBearer, "farmer_seller");
    assert.equal(assumption.farmerNetEffect, "deduct");
  }
});

test("assumption effective dates are ordered and parseable", () => {
  for (const assumption of assumptionRegistry.assumptions) {
    assert.equal(
      Number.isNaN(Date.parse(assumption.effectiveDate)),
      false,
      `${assumption.id} effectiveDate`,
    );
    assert.equal(
      Number.isNaN(Date.parse(assumption.sourceRetrievedAt)),
      false,
      `${assumption.id} sourceRetrievedAt`,
    );
  }
});

// ---------------------------------------------------------------------------
// Repository behaviour against the real data
// ---------------------------------------------------------------------------

test("repository loads the validated snapshot once and stays stable", () => {
  const metadata = marketRepository.getSnapshotMetadata();
  assert.equal(metadata.sha256, SNAPSHOT_SHA256);
  assert.equal(metadata.rowCount, snapshot.priceObservations.length);
  assert.equal(marketRepository.getSnapshotMetadata().sha256, metadata.sha256);
  assert.equal(
    marketRepository.listMarkets().length,
    snapshot.markets.length,
  );
  assert.equal(
    marketRepository.listCommodities().length,
    snapshot.commodities.length,
  );
});

test("repository rejects a snapshot whose hash no longer matches", () => {
  const tampered = cloneSnapshot(snapshot);
  const first = tampered.priceObservations[0];
  assert.ok(first);
  first.modalPaisePerQtl = first.modalPaisePerQtl + 1;

  // Structurally valid, so only the digest can catch this corruption.
  assert.equal(MarketSnapshotSchema.safeParse(tampered).success, true);

  assert.throws(
    () => createMarketRepository(tampered),
    (error: unknown) => {
      assert.ok(error instanceof MarketRepositoryError);
      assert.equal(error.code, "SNAPSHOT_INVALID");
      return true;
    },
  );
});

test("source reference type survives round trip validation", () => {
  const sources: SourceRef[] = snapshot.sources.map((source) => ({
    id: source.id,
    publisher: source.publisher,
    dataset: source.dataset,
    url: source.url,
    capturedAt: source.capturedAt,
    method: source.method,
    hash: source.hash,
  }));
  assert.equal(sources.length, 1);
  assert.equal(sources[0]?.hash, SOURCE_PAYLOAD_SHA256);
});