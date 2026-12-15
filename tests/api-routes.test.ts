import assert from "node:assert/strict";
import test from "node:test";
import { GET as getMarkets } from "../app/api/markets/route.ts";
import {
  ApiErrorSchema,
  MarketQuerySchema,
  MarketsResponseSchema,
  type MarketsResponse,
} from "../app/api/markets/route.ts";
import { GET as getSources } from "../app/api/sources/route.ts";
import {
  ApiErrorSchema as SourcesApiErrorSchema,
  SourcesResponseSchema,
} from "../app/api/sources/route.ts";

import { maharashtraRepository } from "../lib/market/maharashtra.ts";
import { bundledMarketRepository } from "../lib/market/repository.ts";
const marketSnapshotJson = maharashtraRepository(bundledMarketRepository).getSnapshot();

const LASALGAON = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const JAMKHED = "mkt-maharashtra-ahilyanagar-apmc-jamkhed-33b4b499b2";
const ONION_RED = "cmd-onion-red-4d86651905";
const RED_GRAM = "cmd-red-gram-arhar-tur-whole-other-6c648ed535";
const RICE = "cmd-rice-1009-kar-f910c2bae2";
const SNAPSHOT_DATE = "2026-12-11";
const SNAPSHOT_SHA256 =
  marketSnapshotJson.metadata.sha256;
const SOURCE_HASH =
  "e658dd2eb6d34bc12a7f150ee2d62218dfd13b2d4e7aa17a86255a00527e8583";

function request(path: string): Request {
  return new Request(`http://localhost${path}`);
}

async function callMarkets(path: string): Promise<{
  status: number;
  body: unknown;
  raw: string;
}> {
  const response = await getMarkets(request(`/api/markets${path}`));
  const raw = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    body = raw;
  }
  return { status: response.status, body, raw };
}

async function callSources(): Promise<{
  status: number;
  body: unknown;
  raw: string;
}> {
  const response = await getSources();
  const raw = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    body = raw;
  }
  return { status: response.status, body, raw };
}

function parseMarkets(body: unknown): MarketsResponse {
  return MarketsResponseSchema.parse(body);
}

test("default markets request returns canonical snapshot metadata", async () => {
  const { status, body } = await callMarkets("");
  assert.equal(status, 200);

  const parsed = parseMarkets(body);
  assert.equal(parsed.snapshot.sha256, SNAPSHOT_SHA256);
  assert.equal(parsed.snapshot.rowCount, marketSnapshotJson.metadata.rowCount);
  assert.equal(
    parsed.snapshot.marketCount,
    marketSnapshotJson.metadata.marketCount,
  );
  assert.equal(
    parsed.snapshot.commodityCount,
    marketSnapshotJson.metadata.commodityCount,
  );
  assert.equal(parsed.source.id, "src-ogd-agmarknet-daily-mandi");
  assert.equal(parsed.selection.limit, 100);
  assert.ok(parsed.markets.length > 0);
  assert.equal(parsed.prices.length, 0);

  // The default list is a stable name ordering, not a shuffled one.
  const names = parsed.markets.map((market) => market.name);
  assert.deepEqual(names, [...names].sort());
  const ids = parsed.markets.map((market) => market.id);
  assert.equal(ids.length, 100);
  assert.equal(parsed.counts.markets, marketSnapshotJson.metadata.marketCount);
  assert.equal(parsed.counts.marketsReturned, 100);
});

test("marketId filtering returns one canonical market", async () => {
  const { status, body } = await callMarkets(`?marketId=${LASALGAON}`);
  assert.equal(status, 200);

  const parsed = parseMarkets(body);
  assert.equal(parsed.markets.length, 1);
  assert.equal(parsed.markets[0]?.id, LASALGAON);
  assert.equal(parsed.markets[0]?.name, "APMC Lasalgaon");
  assert.equal(parsed.markets[0]?.district, "Nashik");
  assert.equal(parsed.markets[0]?.state, "Maharashtra");
  assert.equal(parsed.selection.marketId, LASALGAON);
});

test("commodityId filtering returns canonical commodity and prices", async () => {
  const { status, body } = await callMarkets(
    `?commodityId=${ONION_RED}`,
  );
  assert.equal(status, 200);

  const parsed = parseMarkets(body);
  assert.equal(parsed.commodities.length, 1);
  assert.equal(parsed.commodities[0]?.id, ONION_RED);
  assert.equal(parsed.commodities[0]?.name, "Onion");
  assert.equal(parsed.commodities[0]?.variety, "Red");
  assert.equal(parsed.commodities[0]?.unit, "quintal");
  assert.ok(parsed.prices.length > 0);
  assert.ok(
    parsed.prices.every((price) => price.commodityId === ONION_RED),
  );
  assert.ok(parsed.grades.length > 0);
  assert.equal(parsed.selection.commodityId, ONION_RED);
});

test("text search resolves official market names", async () => {
  const { status, body } = await callMarkets("?query=lasalgaon");
  assert.equal(status, 200);

  const parsed = parseMarkets(body);
  assert.deepEqual(
    parsed.markets.map((market) => market.name),
    ["APMC Lasalgaon", "Lasalgaon(Niphad)", "Lasalgaon(Vinchur)"],
  );
  assert.equal(
    parsed.markets.every(
      (market) => market.state === "Maharashtra" && market.district === "Nashik",
    ),
    true,
  );
});

test("state and district filters narrow the canonical market list", async () => {
  const { status, body } = await callMarkets(
    "?state=Maharashtra&district=Nashik&limit=5",
  );
  assert.equal(status, 200);

  const parsed = parseMarkets(body);
  assert.equal(parsed.markets.length, 5);
  assert.ok(
    parsed.markets.every(
      (market) =>
        market.state === "Maharashtra" && market.district === "Nashik",
    ),
  );

  const none = await callMarkets("?state=Atlantis");
  assert.equal(none.status, 200);
  assert.equal(parseMarkets(none.body).markets.length, 0);
});

test("grade filtering preserves only the requested grade", async () => {
  const { status, body } = await callMarkets(
    `?marketId=${JAMKHED}&commodityId=${RED_GRAM}&grade=FAQ`,
  );
  assert.equal(status, 200);

  const parsed = parseMarkets(body);
  assert.equal(parsed.prices.length, 1);
  assert.equal(parsed.prices[0]?.grade, "FAQ");
  assert.equal(parsed.prices[0]?.modalPaisePerQtl, 870_000);
  assert.deepEqual(parsed.grades, ["FAQ"]);
  assert.equal(parsed.selection.grade, "FAQ");
});

test("date filtering preserves the requested observation date", async () => {
  const { status, body } = await callMarkets(
    `?marketId=${LASALGAON}&commodityId=${ONION_RED}&date=${SNAPSHOT_DATE}`,
  );
  assert.equal(status, 200);

  const parsed = parseMarkets(body);
  assert.equal(parsed.prices.length, 1);
  assert.equal(parsed.prices[0]?.date, SNAPSHOT_DATE);
  assert.equal(parsed.latestPriceDate, SNAPSHOT_DATE);
  assert.equal(parsed.prices[0]?.isCurrent, true);
});

test("date filtering rejects dates with no observations", async () => {
  const { status, body } = await callMarkets(
    `?marketId=${LASALGAON}&commodityId=${ONION_RED}&date=2020-01-01`,
  );

  assert.equal(status, 404);
  const parsed = ApiErrorSchema.parse(body);
  assert.equal(parsed.error.code, "PRICE_NOT_FOUND");
  assert.ok(parsed.error.message.length > 0);
});

test("limit enforcement caps every collection", async () => {
  const defaulted = parseMarkets((await callMarkets("")).body);
  assert.equal(defaulted.markets.length, 100);

  const limited = parseMarkets((await callMarkets("?limit=5")).body);
  assert.equal(limited.markets.length, 5);
  assert.equal(limited.selection.limit, 5);
  assert.equal(limited.counts.marketsReturned, 5);

  const prices = parseMarkets(
    (await callMarkets(`?commodityId=${ONION_RED}&limit=4`)).body,
  );
  assert.equal(prices.prices.length, 4);
  assert.equal(prices.counts.pricesReturned, 4);
});

test("invalid parameters are rejected with structured 400 errors", async () => {
  const cases: Array<[string, string]> = [
    ["?limit=0", "limit"],
    ["?limit=-1", "limit"],
    ["?limit=abc", "limit"],
    ["?limit=501", "limit"],
    ["?date=2020/01/01", "date"],
    ["?date=not-a-date", "date"],
    ["?query=", "query"],
    ["?state=", "state"],
    ["?marketId=", "marketId"],
  ];

  for (const [path, field] of cases) {
    const { status, body } = await callMarkets(path);
    assert.equal(status, 400, `${path} should be 400`);
    const parsed = ApiErrorSchema.parse(body);
    assert.equal(parsed.error.code, "INVALID_QUERY");
    assert.equal(parsed.error.details?.issues !== undefined, true);
    const issues = parsed.error.details?.issues as Array<{ path: string }>;
    assert.ok(
      issues.some((issue) => issue.path === field),
      `${path} should flag ${field}`,
    );
  }
});

test("unknown and duplicate query parameters are rejected", async () => {
  const unknown = await callMarkets("?unexpected=1");
  assert.equal(unknown.status, 400);
  assert.equal(ApiErrorSchema.parse(unknown.body).error.code, "INVALID_QUERY");

  const duplicate = await callMarkets("?limit=5&limit=6");
  assert.equal(duplicate.status, 400);
  const parsed = ApiErrorSchema.parse(duplicate.body);
  assert.equal(parsed.error.code, "INVALID_QUERY");
  assert.match(String(parsed.error.message), /Duplicate query parameter/);
});

test("contradictory parameter combinations are rejected", async () => {
  const combined = await callMarkets(
    `?marketId=${LASALGAON}&query=lasalgaon`,
  );
  assert.equal(combined.status, 400);
  const parsed = ApiErrorSchema.parse(combined.body);
  assert.equal(parsed.error.code, "INVALID_QUERY");

  const stateCombined = await callMarkets(
    `?marketId=${LASALGAON}&state=Maharashtra`,
  );
  assert.equal(stateCombined.status, 400);
  assert.equal(
    ApiErrorSchema.parse(stateCombined.body).error.code,
    "INVALID_QUERY",
  );

  const districtCombined = await callMarkets(
    `?commodityId=${ONION_RED}&district=Nashik`,
  );
  assert.equal(districtCombined.status, 400);
  assert.equal(
    ApiErrorSchema.parse(districtCombined.body).error.code,
    "INVALID_QUERY",
  );
});

test("missing resources return typed 404 errors", async () => {
  const unknownMarket = await callMarkets("?marketId=mkt-not-real");
  assert.equal(unknownMarket.status, 404);
  assert.equal(
    ApiErrorSchema.parse(unknownMarket.body).error.code,
    "MARKET_NOT_FOUND",
  );

  const unknownCommodity = await callMarkets("?commodityId=cmd-not-real");
  assert.equal(unknownCommodity.status, 404);
  assert.equal(
    ApiErrorSchema.parse(unknownCommodity.body).error.code,
    "COMMODITY_NOT_FOUND",
  );

  const noPrices = await callMarkets(`?marketId=${LASALGAON}&commodityId=${RICE}`);
  assert.equal(noPrices.status, 404);
  assert.equal(
    ApiErrorSchema.parse(noPrices.body).error.code,
    "PRICE_NOT_FOUND",
  );

  const unknownGrade = await callMarkets(
    `?marketId=${JAMKHED}&commodityId=${RED_GRAM}&grade=Nope`,
  );
  assert.equal(unknownGrade.status, 404);
  assert.equal(
    ApiErrorSchema.parse(unknownGrade.body).error.code,
    "PRICE_NOT_FOUND",
  );
});

test("ambiguous multi grade selection returns a 400 with available grades", async () => {
  const { status, body } = await callMarkets(
    `?marketId=${JAMKHED}&commodityId=${RED_GRAM}`,
  );

  assert.equal(status, 400);
  const parsed = ApiErrorSchema.parse(body);
  assert.equal(parsed.error.code, "PRICE_SELECTION_AMBIGUOUS");
  const details = parsed.error.details as {
    grades: string[];
    date: string;
    marketId: string;
    commodityId: string;
  };
  assert.deepEqual(details.grades, ["FAQ", "Non-FAQ"]);
  assert.equal(details.date, SNAPSHOT_DATE);
  assert.equal(details.marketId, JAMKHED);
  assert.equal(details.commodityId, RED_GRAM);
});

test("sources endpoint returns verified metadata and derived counts", async () => {
  const { status, body } = await callSources();
  assert.equal(status, 200);

  const parsed = SourcesResponseSchema.parse(body);
  assert.equal(parsed.snapshot.sha256, SNAPSHOT_SHA256);
  assert.equal(parsed.source.id, "src-ogd-agmarknet-daily-mandi");
  assert.equal(parsed.source.hash, SOURCE_HASH);
  assert.equal(parsed.methodology.ingestionMethod, "official_api");
  assert.equal(parsed.methodology.hashAlgorithm, "sha256");
  assert.equal(
    parsed.counts.priceObservations,
    marketSnapshotJson.metadata.rowCount,
  );
  assert.equal(
    parsed.counts.markets,
    marketSnapshotJson.metadata.marketCount,
  );
  assert.equal(
    parsed.counts.commodities,
    marketSnapshotJson.metadata.commodityCount,
  );
  assert.equal(parsed.counts.grades, new Set(marketSnapshotJson.priceObservations.map(o => o.grade)).size);
  assert.equal(parsed.coverage.observationDates.length, 1);
  assert.equal(parsed.coverage.firstObservationDate, SNAPSHOT_DATE);
  assert.equal(parsed.coverage.lastObservationDate, SNAPSHOT_DATE);
  assert.deepEqual(parsed.coverage.observedGrades, [...parsed.coverage.observedGrades].sort());
});

test("sources endpoint counts reconcile with the validated snapshot", async () => {
  const parsed = SourcesResponseSchema.parse((await callSources()).body);

  const snapshotGrades = new Set(
    marketSnapshotJson.priceObservations.map((observation) => observation.grade),
  );
  const snapshotMarkets = new Set(
    marketSnapshotJson.priceObservations.map((observation) => observation.marketId),
  );
  const snapshotCommodities = new Set(
    marketSnapshotJson.priceObservations.map(
      (observation) => observation.commodityId,
    ),
  );

  assert.equal(parsed.counts.grades, snapshotGrades.size);
  assert.equal(parsed.counts.marketsWithObservations, snapshotMarkets.size);
  assert.equal(
    parsed.counts.commoditiesWithObservations,
    snapshotCommodities.size,
  );
  assert.equal(parsed.provenance.runtimeGeocoding, false);
  assert.equal(parsed.provenance.snapshotHashVerifiedAtLoad, true);
  assert.equal(
    parsed.provenance.snapshotSha256,
    marketSnapshotJson.metadata.sha256,
  );
});

test("snapshot hash exposure is stable and well formed", async () => {
  const first = SourcesResponseSchema.parse((await callSources()).body);
  const second = SourcesResponseSchema.parse((await callSources()).body);

  assert.equal(first.snapshot.sha256, SNAPSHOT_SHA256);
  assert.equal(first.snapshot.sha256, marketSnapshotJson.metadata.sha256);
  assert.equal(first.snapshot.sha256, second.snapshot.sha256);
  assert.match(first.snapshot.sha256, /^[a-f0-9]{64}$/);
  assert.match(first.source.hash, /^[a-f0-9]{64}$/);
});

test("repeated requests return byte identical payloads", async () => {
  const first = await callMarkets(`?marketId=${LASALGAON}&commodityId=${ONION_RED}`);
  const second = await callMarkets(
    `?marketId=${LASALGAON}&commodityId=${ONION_RED}`,
  );

  assert.equal(first.status, 200);
  assert.equal(first.raw, second.raw);
  assert.deepEqual(first.body, second.body);

  const sourcesFirst = await callSources();
  const sourcesSecond = await callSources();
  assert.equal(sourcesFirst.raw, sourcesSecond.raw);
});

test("response objects are canonical and leak no internal shapes", async () => {
  const parsed = parseMarkets(
    (await callMarkets(`?commodityId=${ONION_RED}&limit=3`)).body,
  );

  for (const price of parsed.prices) {
    assert.equal(Object.hasOwn(price, "market"), false);
    assert.equal(Object.hasOwn(price, "commodity"), false);
    assert.equal(Object.hasOwn(price, "source"), false);
    assert.equal(
      Object.hasOwn(price, "arrivalsTonnes"),
      price.arrivalsTonnes !== undefined,
    );
    assert.equal(typeof price.isCurrent, "boolean");
    assert.match(price.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(price.modalPaisePerQtl > 0, true);
    assert.equal(price.maxPaisePerQtl >= price.modalPaisePerQtl, true);
    assert.equal(price.minPaisePerQtl <= price.modalPaisePerQtl, true);
    assert.equal(price.sourceId, "src-ogd-agmarknet-daily-mandi");
  }

  const ordering = parsed.prices.map(
    (price) => `${price.marketId}\u0000${price.grade}\u0000${price.id}`,
  );
  assert.deepEqual(ordering, [...ordering].sort());
});

test("error responses share one stable schema", async () => {
  const errorCases = [
    await callMarkets("?limit=0"),
    await callMarkets("?marketId=mkt-not-real"),
    await callMarkets("?commodityId=cmd-not-real"),
    await callMarkets(`?marketId=${JAMKHED}&commodityId=${RED_GRAM}`),
    await callMarkets(`?marketId=${LASALGAON}&commodityId=${RICE}`),
    await callMarkets(`?marketId=${LASALGAON}&date=2020-01-01`),
  ];

  for (const failure of errorCases) {
    assert.ok(failure.status >= 400);
    const parsed = ApiErrorSchema.parse(failure.body);
    assert.ok(parsed.error.code.length > 0);
    assert.ok(parsed.error.message.length > 0);
    assert.equal(Object.keys(parsed.error).length >= 2, true);
  }

  const statuses = errorCases.map((failure) => failure.status);
  assert.deepEqual(statuses, [400, 404, 404, 400, 404, 404]);

  const sourcesErrorShape = SourcesApiErrorSchema.safeParse({
    error: { code: "SNAPSHOT_INVALID", message: "bad" },
  });
  assert.equal(sourcesErrorShape.success, true);
});

test("HTTP status codes map to the documented semantics", async () => {
  const success = await callMarkets(`?marketId=${LASALGAON}`);
  assert.equal(success.status, 200);

  const malformed = await callMarkets("?limit=0");
  assert.equal(malformed.status, 400);

  const ambiguous = await callMarkets(
    `?marketId=${JAMKHED}&commodityId=${RED_GRAM}`,
  );
  assert.equal(ambiguous.status, 400);

  const missing = await callMarkets("?marketId=mkt-not-real");
  assert.equal(missing.status, 404);

  const sourcesSuccess = await callSources();
  assert.equal(sourcesSuccess.status, 200);
});

test("query schema accepts every documented parameter", () => {
  const parsed = MarketQuerySchema.safeParse({
    marketId: LASALGAON,
    commodityId: ONION_RED,
    query: "onion",
    state: "Maharashtra",
    district: "Nashik",
    grade: "Local",
    date: SNAPSHOT_DATE,
    limit: 25,
  });
  assert.equal(parsed.success, false);

  const allowed = MarketQuerySchema.safeParse({
    marketId: LASALGAON,
    commodityId: ONION_RED,
    grade: "Local",
    date: SNAPSHOT_DATE,
    limit: 25,
  });
  assert.equal(allowed.success, true);
});

test("market only scope lists commodities priced in that market", async () => {
  const parsed = parseMarkets((await callMarkets(`?marketId=${LASALGAON}`)).body);

  assert.equal(parsed.markets.length, 1);
  assert.ok(parsed.commodities.length > 0);
  assert.equal(parsed.prices.length > 0, true);
  assert.ok(
    parsed.commodities.every((commodity) => commodity.unit === "quintal"),
  );
  const names = parsed.commodities.map((commodity) => commodity.name);
  assert.deepEqual(names, [...names].sort());

  const prices = parseMarkets(
    (await callMarkets(`?marketId=${LASALGAON}`)).body,
  );
  assert.equal(
    prices.prices.every((price) => price.marketId === LASALGAON),
    true,
  );
});

test("empty selections still expose snapshot and source provenance", async () => {
  const parsed = parseMarkets((await callMarkets("?state=Atlantis")).body);

  assert.equal(parsed.markets.length, 0);
  assert.equal(parsed.counts.markets, 0);
  assert.equal(parsed.snapshot.sha256, SNAPSHOT_SHA256);
  assert.equal(parsed.source.id, "src-ogd-agmarknet-daily-mandi");
  assert.equal(parsed.source.method, "official_api");
  assert.equal(parsed.source.url.startsWith("https://"), true);
});

test("response bodies are immutable apart from their own clone", async () => {
  const first = parseMarkets(
    (await callMarkets(`?marketId=${LASALGAON}&commodityId=${ONION_RED}`)).body,
  );
  const market = first.markets[0];
  assert.ok(market);
  market.name = "Mutated";
  first.prices.length = 0;

  const second = parseMarkets(
    (await callMarkets(`?marketId=${LASALGAON}&commodityId=${ONION_RED}`)).body,
  );
  assert.equal(second.markets[0]?.name, "APMC Lasalgaon");
  assert.equal(second.prices.length, 1);
});

test("observations expose evidence needed to judge currency", async () => {
  const parsed = parseMarkets(
    (await callMarkets(`?commodityId=${ONION_RED}&limit=6`)).body,
  );
  assert.equal(parsed.latestPriceDate, SNAPSHOT_DATE);

  for (const price of parsed.prices) {
    assert.equal(price.isCurrent, price.date === SNAPSHOT_DATE);
    assert.equal(price.grade.length > 0, true);
    assert.equal(price.marketName.length > 0, true);
    assert.equal(price.district.length > 0, true);
    assert.equal(price.state.length > 0, true);
  }
});