import assert from "node:assert/strict";
import test from "node:test";
import marketSnapshotJson from "../data/market-snapshot.json" with {
  type: "json",
};
import {
  MarketRepositoryError,
  type MarketRepositoryErrorCode,
  createMarketRepository,
  getCommodityById,
  getGradesForMarketCommodity,
  getLatestPriceObservation,
  getMarketById,
  getPriceObservations,
  getSnapshotMetadata,
  getSourceMetadata,
  listCommodities,
  listMarkets,
  searchMarkets,
} from "../lib/market/repository.ts";

const LASALGAON = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const JAMKHED = "mkt-maharashtra-ahilyanagar-apmc-jamkhed-33b4b499b2";
const ONION_RED = "cmd-onion-red-4d86651905";
const RED_GRAM = "cmd-red-gram-arhar-tur-whole-other-6c648ed535";
const RICE = "cmd-rice-1009-kar-f910c2bae2";
const SNAPSHOT_SHA256 =
  "758eadea6852dc7de55dd0a9e136ed0958c0e952c83d224d2a5c12763b7cac15";

function expectRepositoryError(
  run: () => unknown,
  code: MarketRepositoryErrorCode,
): MarketRepositoryError {
  try {
    run();
  } catch (error) {
    assert.ok(
      error instanceof MarketRepositoryError,
      `Expected MarketRepositoryError, received ${String(error)}`,
    );
    assert.equal(error.code, code);
    return error;
  }
  assert.fail(`Expected repository error ${code}`);
}

test("loads and validates the snapshot once", () => {
  const metadata = getSnapshotMetadata();

  assert.equal(metadata.schemaVersion, "1.0.0");
  assert.equal(metadata.sha256, SNAPSHOT_SHA256);
  assert.equal(metadata.rowCount, 17_357);
  assert.equal(metadata.marketCount, 1_851);
  assert.equal(metadata.commodityCount, 854);
  assert.equal(listMarkets().length, metadata.marketCount);
  assert.equal(listCommodities().length, metadata.commodityCount);

  const repository = createMarketRepository(marketSnapshotJson);
  assert.equal(
    repository.getMarketById(LASALGAON).name,
    "APMC Lasalgaon",
  );
});

test("rejects invalid, inconsistent, and hash-mismatched snapshots", () => {
  expectRepositoryError(
    () => createMarketRepository({}),
    "SNAPSHOT_INVALID",
  );

  const inconsistent = {
    ...marketSnapshotJson,
    metadata: { ...marketSnapshotJson.metadata, rowCount: 1 },
  };
  expectRepositoryError(
    () => createMarketRepository(inconsistent),
    "SNAPSHOT_INVALID",
  );

  const tampered = structuredClone(marketSnapshotJson);
  const firstMarket = tampered.markets[0];
  assert.ok(firstMarket);
  firstMarket.name = "Tampered market";
  const hashError = expectRepositoryError(
    () => createMarketRepository(tampered),
    "SNAPSHOT_INVALID",
  );
  assert.equal(hashError.details.expectedSha256, SNAPSHOT_SHA256);
  assert.notEqual(hashError.details.actualSha256, SNAPSHOT_SHA256);
});

test("returns exact markets by stable id", () => {
  const market = getMarketById(LASALGAON);

  assert.deepEqual(market, {
    id: LASALGAON,
    name: "APMC Lasalgaon",
    district: "Nashik",
    state: "Maharashtra",
  });
  expectRepositoryError(
    () => getMarketById("mkt-not-real"),
    "MARKET_NOT_FOUND",
  );
  expectRepositoryError(() => getMarketById(" "), "INVALID_FILTER");
});

test("searches markets by name and official location fields", () => {
  const matches = searchMarkets({ query: "lasalgaon" });

  assert.deepEqual(
    matches.map((market) => market.name),
    [
      "APMC Lasalgaon",
      "Lasalgaon(Niphad)",
      "Lasalgaon(Vinchur)",
    ],
  );
  assert.ok(matches.every((market) => market.id.length > 0));
  assert.equal(
    getMarketById(matches[0]?.id ?? "").name,
    "APMC Lasalgaon",
  );

  const filtered = searchMarkets({
    query: "lasalgaon",
    state: "maharashtra",
    district: "NASHIK",
    limit: 1,
  });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0]?.id, LASALGAON);

  assert.deepEqual(searchMarkets({ query: "no-such-market" }), []);
  expectRepositoryError(
    () => searchMarkets({ query: "   " }),
    "INVALID_FILTER",
  );
  expectRepositoryError(
    () => searchMarkets({ limit: 0 }),
    "INVALID_FILTER",
  );
  expectRepositoryError(
    () =>
      searchMarkets({
        unsupported: "value",
      } as never),
    "INVALID_FILTER",
  );
});

test("returns exact commodities by stable id", () => {
  assert.deepEqual(getCommodityById(ONION_RED), {
    id: ONION_RED,
    name: "Onion",
    variety: "Red",
    unit: "quintal",
  });
  expectRepositoryError(
    () => getCommodityById("cmd-not-real"),
    "COMMODITY_NOT_FOUND",
  );
  expectRepositoryError(() => getCommodityById(""), "INVALID_FILTER");
});

test("returns enriched price observations with official fields", () => {
  const observations = getPriceObservations({
    marketId: LASALGAON,
    commodityId: ONION_RED,
  });

  assert.equal(observations.length, 1);
  const observation = observations[0];
  assert.ok(observation);
  assert.deepEqual(
    {
      id: observation.id,
      marketId: observation.marketId,
      commodityId: observation.commodityId,
      date: observation.date,
      grade: observation.grade,
      minPaisePerQtl: observation.minPaisePerQtl,
      maxPaisePerQtl: observation.maxPaisePerQtl,
      modalPaisePerQtl: observation.modalPaisePerQtl,
      sourceId: observation.sourceId,
    },
    {
      id: "obs-88d5c279ce92d2d330e8",
      marketId: LASALGAON,
      commodityId: ONION_RED,
      date: "2026-12-11",
      grade: "Local",
      minPaisePerQtl: 50_100,
      maxPaisePerQtl: 290_000,
      modalPaisePerQtl: 210_000,
      sourceId: "src-ogd-agmarknet-daily-mandi",
    },
  );
  assert.equal(observation.market.name, "APMC Lasalgaon");
  assert.equal(observation.market.district, "Nashik");
  assert.equal(observation.market.state, "Maharashtra");
  assert.equal(observation.commodity.name, "Onion");
  assert.equal(observation.commodity.variety, "Red");
  assert.equal(
    observation.source.id,
    "src-ogd-agmarknet-daily-mandi",
  );
  assert.equal(
    observation.source.dataset,
    "Current Daily Price of Various Commodities from Various Markets (Mandi)",
  );
});

test("filters price observations without collapsing grades", () => {
  const byDate = getPriceObservations({
    marketId: LASALGAON,
    commodityId: ONION_RED,
    date: "2026-12-11",
  });
  assert.equal(byDate.length, 1);

  const byRange = getPriceObservations({
    marketId: LASALGAON,
    commodityId: ONION_RED,
    fromDate: "2026-12-11",
    toDate: "2026-12-11",
  });
  assert.equal(byRange.length, 1);

  const byGrade = getPriceObservations({
    marketId: LASALGAON,
    commodityId: ONION_RED,
    grade: "Local",
  });
  assert.equal(byGrade.length, 1);

  expectRepositoryError(
    () =>
      getPriceObservations({
        marketId: LASALGAON,
        commodityId: ONION_RED,
        grade: "NoSuchGrade",
      }),
    "PRICE_NOT_FOUND",
  );
  expectRepositoryError(
    () =>
      getPriceObservations({
        marketId: LASALGAON,
        commodityId: ONION_RED,
        date: "2026-12-11",
        fromDate: "2026-12-11",
      }),
    "INVALID_FILTER",
  );
  expectRepositoryError(
    () =>
      getPriceObservations({
        fromDate: "2026-12-12",
        toDate: "2026-12-11",
      }),
    "INVALID_FILTER",
  );
  expectRepositoryError(
    () =>
      getPriceObservations({
        unsupported: "value",
      } as never),
    "INVALID_FILTER",
  );
});

test("selects the newest available observation date deterministically", () => {
  const latest = getLatestPriceObservation(LASALGAON, ONION_RED);
  const pairDates = marketSnapshotJson.priceObservations
    .filter(
      (observation) =>
        observation.marketId === LASALGAON &&
        observation.commodityId === ONION_RED,
    )
    .map((observation) => observation.date)
    .sort();
  const newestDate = pairDates.at(-1);

  assert.equal(latest.date, newestDate);
  assert.equal(latest.date, "2026-12-11");
  assert.equal(latest.grade, "Local");
  assert.equal(latest.modalPaisePerQtl, 210_000);
});

test("preserves multiple grades for one market, commodity, and date", () => {
  const observations = getPriceObservations({
    marketId: JAMKHED,
    commodityId: RED_GRAM,
    date: "2026-12-11",
  });

  assert.equal(observations.length, 2);
  assert.deepEqual(
    observations.map((observation) => observation.grade),
    ["FAQ", "Non-FAQ"],
  );
  assert.equal(
    new Set(observations.map((observation) => observation.id)).size,
    2,
  );
  assert.deepEqual(
    getGradesForMarketCommodity(JAMKHED, RED_GRAM),
    ["FAQ", "Non-FAQ"],
  );
});

test("handles ambiguous grades and explicit grade selection", () => {
  const ambiguous = expectRepositoryError(
    () => getLatestPriceObservation(JAMKHED, RED_GRAM),
    "PRICE_SELECTION_AMBIGUOUS",
  );
  assert.deepEqual(ambiguous.details.grades, ["FAQ", "Non-FAQ"]);
  assert.equal(ambiguous.details.date, "2026-12-11");
  assert.ok(Array.isArray(ambiguous.details.observations));
  assert.equal(ambiguous.details.observations.length, 2);

  const faq = getLatestPriceObservation(JAMKHED, RED_GRAM, "FAQ");
  assert.equal(faq.grade, "FAQ");
  assert.equal(faq.modalPaisePerQtl, 870_000);

  const nonFaq = getLatestPriceObservation(JAMKHED, RED_GRAM, "Non-FAQ");
  assert.equal(nonFaq.grade, "Non-FAQ");
  assert.equal(nonFaq.modalPaisePerQtl, 765_000);

  const missingGrade = expectRepositoryError(
    () => getLatestPriceObservation(JAMKHED, RED_GRAM, "Grade A"),
    "PRICE_NOT_FOUND",
  );
  assert.equal(missingGrade.details.grade, "Grade A");
  assert.equal(missingGrade.details.date, "2026-12-11");
});

test("returns typed errors for missing markets, commodities, and prices", () => {
  expectRepositoryError(
    () => getPriceObservations({ marketId: "mkt-not-real" }),
    "MARKET_NOT_FOUND",
  );
  expectRepositoryError(
    () => getPriceObservations({ commodityId: "cmd-not-real" }),
    "COMMODITY_NOT_FOUND",
  );
  expectRepositoryError(
    () =>
      getPriceObservations({
        marketId: LASALGAON,
        commodityId: RICE,
      }),
    "PRICE_NOT_FOUND",
  );
  expectRepositoryError(
    () => getLatestPriceObservation(LASALGAON, RICE),
    "PRICE_NOT_FOUND",
  );
  expectRepositoryError(
    () => getGradesForMarketCommodity(LASALGAON, RICE),
    "PRICE_NOT_FOUND",
  );
  expectRepositoryError(
    () => getGradesForMarketCommodity("mkt-not-real", RICE),
    "MARKET_NOT_FOUND",
  );
  expectRepositoryError(
    () => getGradesForMarketCommodity(LASALGAON, "cmd-not-real"),
    "COMMODITY_NOT_FOUND",
  );
});

test("repeated lookups are deterministic", () => {
  assert.deepEqual(
    getLatestPriceObservation(LASALGAON, ONION_RED),
    getLatestPriceObservation(LASALGAON, ONION_RED),
  );
  assert.deepEqual(
    getPriceObservations({
      marketId: JAMKHED,
      commodityId: RED_GRAM,
    }),
    getPriceObservations({
      marketId: JAMKHED,
      commodityId: RED_GRAM,
    }),
  );
  assert.deepEqual(
    searchMarkets({ query: "lasalgaon" }),
    searchMarkets({ query: "lasalgaon" }),
  );
  assert.deepEqual(getSnapshotMetadata(), getSnapshotMetadata());
  assert.deepEqual(getSourceMetadata(), getSourceMetadata());
});

test("returns official source metadata", () => {
  const source = getSourceMetadata();

  assert.equal(source.id, "src-ogd-agmarknet-daily-mandi");
  assert.equal(
    source.publisher,
    "Ministry of Agriculture and Farmers Welfare, Department of Agriculture and Farmers Welfare",
  );
  assert.equal(
    source.dataset,
    "Current Daily Price of Various Commodities from Various Markets (Mandi)",
  );
  assert.equal(source.method, "official_api");
  assert.equal(
    source.url,
    "https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070",
  );
  assert.equal(
    source.hash,
    "e658dd2eb6d34bc12a7f150ee2d62218dfd13b2d4e7aa17a86255a00527e8583",
  );
});

test("defensively copies markets, commodities, observations, and metadata", () => {
  const market = getMarketById(LASALGAON);
  market.name = "Mutated";
  market.district = "Mutated";
  assert.equal(getMarketById(LASALGAON).name, "APMC Lasalgaon");
  assert.equal(getMarketById(LASALGAON).district, "Nashik");

  const commodity = getCommodityById(ONION_RED);
  commodity.name = "Mutated";
  commodity.variety = "Mutated";
  assert.equal(getCommodityById(ONION_RED).name, "Onion");
  assert.equal(getCommodityById(ONION_RED).variety, "Red");

  const metadata = getSnapshotMetadata();
  metadata.sha256 = "0".repeat(64);
  metadata.rowCount = 0;
  assert.equal(getSnapshotMetadata().sha256, SNAPSHOT_SHA256);
  assert.equal(getSnapshotMetadata().rowCount, 17_357);

  const source = getSourceMetadata();
  source.dataset = "Mutated";
  source.hash = "0".repeat(64);
  assert.notEqual(getSourceMetadata().dataset, "Mutated");
  assert.notEqual(getSourceMetadata().hash, "0".repeat(64));

  const observations = getPriceObservations({
    marketId: LASALGAON,
    commodityId: ONION_RED,
  });
  const observation = observations[0];
  assert.ok(observation);
  observation.modalPaisePerQtl = 1;
  observation.grade = "Mutated";
  observation.market.name = "Mutated";
  observation.commodity.name = "Mutated";
  observation.source.hash = "0".repeat(64);

  const fresh = getPriceObservations({
    marketId: LASALGAON,
    commodityId: ONION_RED,
  })[0];
  assert.ok(fresh);
  assert.equal(fresh.modalPaisePerQtl, 210_000);
  assert.equal(fresh.grade, "Local");
  assert.equal(fresh.market.name, "APMC Lasalgaon");
  assert.equal(fresh.commodity.name, "Onion");
  assert.notEqual(fresh.source.hash, "0".repeat(64));
});

test("defensively copies list and search results", () => {
  const markets = listMarkets();
  assert.ok(markets[0]);
  markets[0].name = "Mutated";
  markets.pop();
  assert.equal(listMarkets().length, 1_851);
  assert.notEqual(listMarkets()[0]?.name, "Mutated");

  const commodities = listCommodities();
  assert.ok(commodities[0]);
  commodities[0].name = "Mutated";
  commodities.pop();
  assert.equal(listCommodities().length, 854);
  assert.notEqual(listCommodities()[0]?.name, "Mutated");

  const matches = searchMarkets({ query: "lasalgaon" });
  assert.ok(matches[0]);
  matches[0].name = "Mutated";
  assert.notEqual(
    searchMarkets({ query: "lasalgaon" })[0]?.name,
    "Mutated",
  );
});
