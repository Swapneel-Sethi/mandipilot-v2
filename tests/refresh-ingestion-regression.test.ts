import assert from "node:assert/strict";
import test from "node:test";
import snapshot from "../data/market-snapshot.json" with { type: "json" };
import { assertNonRegressingObservationDate, buildSnapshotFromRows, normalizeRefreshRow, validateOfficialPage, RefreshError } from "../lib/market/refresh-service.ts";
import { createMarketRepository } from "../lib/market/repository.ts";

const observation = snapshot.priceObservations.find((item) => item.commodityId === "cmd-apple-other-a53a765347" && item.marketId === "mkt-maharashtra-nashik-apmc-nasik-210c732adc")!;
const market = snapshot.markets.find((item) => item.id === observation.marketId)!;
const commodity = snapshot.commodities.find((item) => item.id === observation.commodityId)!;
const input = {
  state: market.state, district: market.district, market: market.name,
  commodity: commodity.name, variety: commodity.variety, grade: observation.grade,
  arrival_date: observation.date,
  min_price: (observation.minPaisePerQtl / 100).toString(),
  modal_price: (observation.modalPaisePerQtl / 100).toString(),
  max_price: (observation.maxPaisePerQtl / 100).toString(),
};

test("refresh accepts official numeric strings but rejects invalid or imprecise prices", () => {
  assert.equal(normalizeRefreshRow(input).ok, true);
  for (const bad of ["0", "1.001", "-2", "1e3", "NaN", " ", Infinity, null]) {
    assert.equal(normalizeRefreshRow({ ...input, modal_price: bad }).ok, false, String(bad));
  }
});

test("refresh uses the original ingestion identity for matching market and commodity", async () => {
  const row = normalizeRefreshRow(input);
  assert.equal(row.ok, true);
  if (!row.ok) return;
  const built = await buildSnapshotFromRows([row.row], undefined, "2026-12-15T00:00:00.000Z");
  assert.ok(built);
  const repository = createMarketRepository(built.snapshot);
  assert.equal(repository.listMarkets()[0].id, market.id);
  assert.equal(repository.listCommodities()[0].id, commodity.id);
  assert.equal(repository.getPriceObservations()[0].id, observation.id);
});

test("older feeds cannot replace an active snapshot", () => {
  assert.throws(() => assertNonRegressingObservationDate("2026-12-13", "2026-12-14"), (error) => error instanceof RefreshError && error.code === "VALIDATION_FAILED");
  assert.doesNotThrow(() => assertNonRegressingObservationDate("2026-12-14", "2026-12-14"));
  assert.doesNotThrow(() => assertNonRegressingObservationDate("2026-12-15", "2026-12-14"));
});

test("official pagination rejects changing totals, missing rows, and oversized feeds", () => {
  const records = Array.from({ length: 1000 }, (_, index) => ({ index }));
  assert.equal(validateOfficialPage({ total: 1001, count: 1000, records }, 0, undefined)?.total, 1001);
  assert.ok(validateOfficialPage({ total: 1001, count: 1, records: [{}] }, 1000, 1001));
  assert.equal(validateOfficialPage({ total: 1002, count: 1, records: [{}] }, 1000, 1001), null);
  assert.equal(validateOfficialPage({ total: 1001, count: 1, records: [] }, 1000, 1001), null);
  assert.equal(validateOfficialPage({ total: 100_001, count: 1000, records }, 0, undefined), null);
  assert.equal(validateOfficialPage({ total: 1001, count: 999, records }, 0, undefined), null);
});

test("refresh recovers unseen districts via complete commodity partitions and rejects incomplete feeds", async () => {
  const { recoverMirrorStateByCommodity } = await import("../lib/market/refresh-service.ts");
  const rows = [
    { state: "Example", district: "Old", commodity: "Apple" },
    { state: "Example", district: "New", commodity: "Onion" },
  ];
  const index = async () => ["Apple", "Onion"];
  const read = async ({ commodity }: { state: string; commodity: string }) => {
    const records = rows.filter(row => row.commodity === commodity);
    return { total: records.length, records };
  };
  assert.deepEqual(await recoverMirrorStateByCommodity("Example", 2, index, read), rows);
  await assert.rejects(recoverMirrorStateByCommodity("Example", 3, index, read), /coverage mismatch/);
  await assert.rejects(recoverMirrorStateByCommodity("Example", 2, async () => ["Apple", "Apple"], read), /ambiguous/);
  await assert.rejects(recoverMirrorStateByCommodity("Example", 2, index, async () => ({ total: 2, records: [rows[0]] })), /Incomplete/);
});

test("refresh does not claim capture time as a source update", async () => {
  const row = normalizeRefreshRow(input);
  assert.equal(row.ok, true);
  if (!row.ok) return;
  const capturedAt = "2026-12-15T00:00:00.000Z";
  const missing = await buildSnapshotFromRows([row.row], undefined, capturedAt);
  assert.ok(missing);
  assert.equal(missing.snapshot.metadata.sourceUpdatedAt, undefined);
  assert.equal(missing.snapshot.sources[0].publishedOrUpdatedAt, undefined);
  const reported = "2026-12-14T12:00:00.000Z";
  const available = await buildSnapshotFromRows([row.row], reported, capturedAt);
  assert.ok(available);
  assert.equal(available.snapshot.metadata.sourceUpdatedAt, reported);
  assert.equal(available.snapshot.sources[0].publishedOrUpdatedAt, reported);
});

test("mirror completeness compares Maharashtra partitions to Maharashtra total", async () => {
  const { fetchMirrorLatestData } = await import("../lib/market/refresh-service.ts");
  const original = globalThis.fetch;
  const seen: URL[] = [];
  const rows = [{ state: "Maharashtra", market: "Pune" }, { state: "Maharashtra", market: "Nasik" }];
  globalThis.fetch = async (url) => {
    const parsed = new URL(String(url));
    seen.push(parsed);
    assert.equal(parsed.searchParams.get("state"), "Maharashtra");
    return Response.json({ data: parsed.searchParams.get("limit") === "1" ? rows.slice(0, 1) : rows,
      meta: { total: 2, source: { retrieved: "2026-12-15T00:00:00Z" } } });
  };
  try {
    const result = await fetchMirrorLatestData();
    assert.equal(result.records.length, 2);
    assert.equal(result.sourceUpdatedAt, undefined);
    assert.ok(seen.length >= 2);
  } finally { globalThis.fetch = original; }
});
