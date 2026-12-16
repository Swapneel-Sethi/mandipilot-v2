import assert from "node:assert/strict";
import test from "node:test";
import { POST as postCompare } from "../app/api/compare/route.ts";
import { CompareResponseSchema } from "../app/api/compare/route.ts";
import {
  calculateRouteEconomics,
  RouteEconomicsError,
} from "../lib/economics/route.ts";
import { compareRouteDestinations } from "../lib/economics/compare.ts";
import {
  createDecisionArtifact,
  verifyDecisionArtifact,
  ARTIFACT_VERIFICATION_CHECK_IDS,
} from "../lib/decision/artifact.ts";
import { resolveOriginLocation } from "../lib/geo/origin.ts";
import {
  marketRepository,
  listMarkets,
} from "../lib/market/repository.ts";
import marketLocationsJson from "../data/market-locations.json" with {
  type: "json",
};

const NASIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const LASALGAON = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const SINNER = "mkt-maharashtra-nashik-apmc-sinner-baea073944";
const ONION_RED = "cmd-onion-red-4d86651905";
const UNRESOLVED_MARKET = "mkt-maharashtra-nashik-apmc-devala-4cc3f231de";

const resolvedMarketIds = new Set(
  marketLocationsJson.locations.map((location) => location.marketId),
);

function requireResolved(query: string) {
  const resolution = resolveOriginLocation(query);
  assert.equal(
    resolution.status,
    "resolved",
    `${query} should resolve: ${resolution.status === "unavailable" ? resolution.message : ""}`,
  );
  if (resolution.status !== "resolved") {
    throw new Error("unreachable");
  }
  return resolution.origin;
}

/**
 * Destinations are derived from the validated snapshot rather than hardcoded,
 * so the test follows the data instead of pinning three market ids.
 */
function tomatoDestinations(limit = 3): {
  commodityId: string;
  marketIds: string[];
} {
  const tomatoCommodityIds = new Set(
    marketRepository
      .listCommodities()
      .filter((commodity) => /^tomato$/i.test(commodity.name))
      .map((commodity) => commodity.id),
  );

  const byMarket = new Map<string, string>();
  for (const observation of marketRepository.getPriceObservations()) {
    if (!tomatoCommodityIds.has(observation.commodityId)) continue;
    if (!resolvedMarketIds.has(observation.marketId)) continue;
    if (observation.market.state !== "Maharashtra") continue;
    if (!byMarket.has(observation.marketId)) {
      byMarket.set(observation.marketId, observation.commodityId);
    }
  }

  const marketIds = [...byMarket.keys()].sort().slice(0, limit);
  assert.ok(marketIds.length >= 2, "need at least two resolved tomato markets");
  const commodityId = byMarket.get(marketIds[0] ?? "");
  assert.ok(commodityId, "need a tomato commodity id");
  return { commodityId, marketIds };
}

function compareBody(origin: Record<string, unknown>, marketIds: string[], commodityId: string) {
  return {
    ...origin,
    commodityId,
    quantityKg: 20_000,
    quantityUnit: "kg" as const,
    destinationMarketIds: marketIds,
    priceSelection: { field: "modal" as const },
  };
}

async function postCompareBody(body: unknown) {
  const response = await postCompare(
    new Request("http://localhost/api/compare", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  return { status: response.status, raw: await response.text() };
}

async function malegaonArtifact() {
  const { commodityId, marketIds } = tomatoDestinations();
  const { status, raw } = await postCompareBody(
    compareBody({ originLocation: "Malegaon" }, marketIds, commodityId),
  );
  assert.equal(status, 200, raw);
  return CompareResponseSchema.parse(JSON.parse(raw)).decisionArtifact;
}

function cloneArtifact<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

// ---------------------------------------------------------------------------
// Origin resolution
// ---------------------------------------------------------------------------

test("a market origin resolves through the validated market registry", () => {
  const origin = requireResolved("Lasalgaon");

  assert.equal(origin.resolutionMethod, "market_registry");
  assert.equal(origin.matchedMarketId, LASALGAON);
  assert.equal(origin.state, "Maharashtra");
  assert.equal(origin.district, "Nashik");
  assert.match(origin.sourceUrl, /^https:\/\/www\.openstreetmap\.org\//);
  assert.equal(origin.source, "openstreetmap_nominatim");
  assert.ok(Number.isFinite(Date.parse(origin.capturedAt)));
});

test("a city origin resolves geographically without a price observation", () => {
  const origin = requireResolved("Malegaon");

  assert.equal(origin.resolutionMethod, "locality_registry");
  assert.equal(origin.resolvedLabel, "Malegaon");
  assert.equal(origin.district, "Nashik");
  assert.equal(origin.state, "Maharashtra");
  assert.equal(origin.latitude, 20.5576062);
  assert.equal(origin.longitude, 74.5246514);
  assert.equal(origin.sourceUrl, "https://www.openstreetmap.org/node/245689525");
  assert.equal(origin.coordinatePrecision, "place_centroid");

  // Malegaon is not a market in the snapshot at all, which is exactly why the
  // origin must not depend on a price observation.
  const malegaonMarkets = marketRepository
    .searchMarkets({ query: "malegaon" })
    .filter((market) => /malegaon/i.test(market.name));
  assert.equal(malegaonMarkets.length, 0, "no Malegaon market in the snapshot");
  assert.equal(origin.matchedMarketId, undefined);
});

test("a town origin and a district headquarters origin both resolve", () => {
  const town = requireResolved("Karad");
  assert.equal(town.state, "Maharashtra");
  assert.equal(town.district, "Satara");

  const headquarters = requireResolved("Solapur");
  assert.equal(headquarters.state, "Maharashtra");
  assert.equal(headquarters.district, "Solapur");

  const withDistrict = requireResolved("Malegaon, Nashik");
  assert.equal(withDistrict.resolvedLabel, "Malegaon");
  assert.equal(withDistrict.canonicalQuery, "malegaon");
});

test("an unresolvable origin fails cleanly instead of guessing", () => {
  const resolution = resolveOriginLocation("Nowhereville Xyz");
  assert.equal(resolution.status, "unavailable");
  if (resolution.status !== "unavailable") return;
  assert.equal(resolution.code, "ORIGIN_UNAVAILABLE");
  assert.match(resolution.message, /could not be resolved/);
  assert.equal(resolution.suggestions.length, 0);

  const empty = resolveOriginLocation("   ");
  assert.equal(empty.status, "unavailable");
});

test("origin resolution does not read the price snapshot", () => {
  // An empty market-location set removes every market-derived coordinate, and
  // the locality cache must still resolve the origin.
  const resolution = resolveOriginLocation("Malegaon", { marketLocations: [] });
  assert.equal(resolution.status, "resolved");
  if (resolution.status !== "resolved") return;
  assert.equal(resolution.origin.resolutionMethod, "locality_registry");
  assert.equal(resolution.origin.resolvedLabel, "Malegaon");
});

// ---------------------------------------------------------------------------
// Geographic origin end to end
// ---------------------------------------------------------------------------

test("Malegaon plus tomato produces a verified decision artifact", async () => {
  const artifact = await malegaonArtifact();

  assert.equal(artifact.request.origin?.resolvedLabel, "Malegaon");
  assert.equal(artifact.request.originMarketId, undefined);
  assert.equal(artifact.verification.passed, true);
  assert.equal(artifact.verification.failedCheckIds.length, 0);

  // The artifact level verifier must still run every check it runs for a
  // market origin artifact: nothing is skipped for a geographic origin.
  const artifactVerification = verifyDecisionArtifact(artifact);
  assert.equal(artifactVerification.passed, true);
  assert.equal(artifactVerification.checks.length, ARTIFACT_VERIFICATION_CHECK_IDS.length);
  for (const id of ARTIFACT_VERIFICATION_CHECK_IDS) {
    if (id === "scenario_availability") continue;
    assert.ok(
      artifactVerification.checks.some((check) => check.id === id),
      `missing verification check ${id}`,
    );
  }
  assert.equal(artifact.verification.failedCheckIds.length, 0);
  assert.equal(artifact.rankedCandidates.length >= 2, true);
  assert.equal(verifyDecisionArtifact(artifact).passed, true);

  // Every candidate carries the geographic origin, never a market origin.
  for (const candidate of artifact.rankedCandidates) {
    const origin = candidate.route.origin;
    assert.equal("originKind" in origin, true);
    if (!("originKind" in origin)) continue;
    assert.equal(origin.resolvedLabel, "Malegaon");
    assert.equal(origin.latitude, 20.5576062);
    assert.equal(origin.longitude, 74.5246514);
  }

  // The recommended destination is a market with observed price evidence.
  const recommended = artifact.rankedCandidates.find(
    (candidate) =>
      candidate.route.destination.id ===
      artifact.recommendation.destinationMarketId,
  );
  assert.ok(recommended);
  assert.ok(recommended.route.price.observationId.length > 0);
  assert.ok(recommended.route.price.date.length > 0);
});

test("a geographic origin is never rendered as a destination market", async () => {
  const artifact = await malegaonArtifact();
  const origin = artifact.rankedCandidates[0]?.route.origin;
  assert.ok(origin);
  if (origin === undefined || !("originKind" in origin)) {
    assert.fail("origin must be geographic");
  }

  assert.equal(origin.originKind, "geographic");
  assert.equal("id" in origin, false, "a geographic origin has no market id");
  assert.equal("name" in origin, false, "a geographic origin has no market name");
  assert.equal(
    artifact.rankedCandidates.some(
      (candidate) => candidate.route.destination.id === origin.matchedMarketId,
    ),
    false,
    "the origin must not be counted as a destination",
  );
});

test("identical requests produce an identical artifact and decision id", async () => {
  const first = await malegaonArtifact();
  const second = await malegaonArtifact();

  assert.equal(first.decisionId, second.decisionId);
  assert.deepEqual(first.rankedCandidates, second.rankedCandidates);
  assert.deepEqual(first.economicsSummary, second.economicsSummary);
  assert.deepEqual(first.request, second.request);
});

test("changing the origin changes distance and the decision identity", async () => {
  const { commodityId, marketIds } = tomatoDestinations();

  const fromMalegaon = await compareRouteDestinations({
    origin: requireResolved("Malegaon"),
    commodityId,
    quantityKg: 20_000,
    destinationMarketIds: marketIds,
    priceSelection: { field: "modal" },
  });
  const fromNagpur = await compareRouteDestinations({
    origin: requireResolved("Nagpur"),
    commodityId,
    quantityKg: 20_000,
    destinationMarketIds: marketIds,
    priceSelection: { field: "modal" },
  });

  const malegaonRoute = fromMalegaon.candidates[0]?.route;
  const nagpurRoute = fromNagpur.candidates[0]?.route;
  assert.ok(malegaonRoute && nagpurRoute);
  assert.notEqual(
    malegaonRoute.distance.metres,
    nagpurRoute.distance.metres,
    "a different origin must change the measured distance",
  );

  const malegaonArtifact = createDecisionArtifact({ comparison: fromMalegaon });
  const nagpurArtifact = createDecisionArtifact({ comparison: fromNagpur });
  assert.notEqual(
    malegaonArtifact.decisionId,
    nagpurArtifact.decisionId,
    "a materially different origin must not share a decision identity",
  );
});

test("a market origin artifact keeps its existing identity shape", async () => {
  const comparison = await compareRouteDestinations({
    originMarketId: NASIK,
    commodityId: ONION_RED,
    quantityKg: 10_000,
    destinationMarketIds: [LASALGAON, SINNER],
    priceSelection: { field: "modal", grade: "Local" },
  });

  assert.equal(comparison.verification.passed, true);
  const artifact = createDecisionArtifact({ comparison });
  assert.equal(artifact.request.originMarketId, NASIK);
  assert.equal(artifact.request.origin, undefined);
  assert.equal(verifyDecisionArtifact(artifact).passed, true);

  const origin = artifact.rankedCandidates[0]?.route.origin;
  assert.ok(origin);
  if (origin === undefined) return;
  assert.equal("originKind" in origin, false, "market origin keeps its shape");
  assert.equal("id" in origin ? origin.id : undefined, NASIK);
});

// ---------------------------------------------------------------------------
// Verification of geographic origin evidence
// ---------------------------------------------------------------------------

test("origin coordinate tampering fails verification", async () => {
  const artifact = await malegaonArtifact();
  const tampered = cloneArtifact(artifact);
  const origin = tampered.rankedCandidates[0]?.route.origin;
  assert.ok(origin && "originKind" in origin);
  if (origin === undefined || !("originKind" in origin)) return;

  origin.latitude = 19.9975;
  origin.longitude = 73.7898;

  const result = verifyDecisionArtifact(tampered);
  assert.equal(result.passed, false);
  assert.ok(result.failedCheckIds.length > 0);
});

test("origin provenance tampering fails verification", async () => {
  const artifact = await malegaonArtifact();
  const tampered = cloneArtifact(artifact);
  const origin = tampered.rankedCandidates[0]?.route.origin;
  assert.ok(origin && "originKind" in origin);
  if (origin === undefined || !("originKind" in origin)) return;

  origin.sourceUrl = "https://www.openstreetmap.org/node/1";

  const result = verifyDecisionArtifact(tampered);
  assert.equal(result.passed, false);
  assert.ok(
    result.failedCheckIds.includes("referenced_markets") ||
      result.failedCheckIds.includes("request_reconciled") ||
      result.failedCheckIds.includes("decision_id_recomputed"),
  );
});

test("destination provenance tampering still fails verification", async () => {
  const artifact = await malegaonArtifact();
  const tampered = cloneArtifact(artifact);
  const destination = tampered.rankedCandidates[0]?.route.destination;
  assert.ok(destination);
  if (destination === undefined) return;

  destination.latitude = destination.latitude + 0.5;

  const result = verifyDecisionArtifact(tampered);
  assert.equal(result.passed, false);
});

test("the geographic origin path does not bypass any verification layer", async () => {
  const artifact = await malegaonArtifact();
  assert.equal(verifyDecisionArtifact(artifact).passed, true);

  // A single altered price must still break evidence verification.
  const tampered = cloneArtifact(artifact);
  const candidate = tampered.rankedCandidates[0];
  assert.ok(candidate);
  if (candidate === undefined) return;
  candidate.route.price.paisePerQtl = candidate.route.price.paisePerQtl + 100;

  assert.equal(verifyDecisionArtifact(tampered).passed, false);
});

// ---------------------------------------------------------------------------
// Destination failures stay distinct from origin failures
// ---------------------------------------------------------------------------

test("a destination without a price observation fails on the destination", async () => {
  const { commodityId, marketIds } = tomatoDestinations();
  const pricedMarketIds = new Set(
    marketRepository
      .getPriceObservations({ commodityId })
      .map((observation) => observation.marketId),
  );

  const withoutTomato = listMarkets()
    .filter(
      (market) =>
        market.state === "Maharashtra" &&
        resolvedMarketIds.has(market.id) &&
        !pricedMarketIds.has(market.id),
    )
    .map((market) => market.id)
    .sort()[0];

  if (withoutTomato === undefined) {
    // Every resolved Maharashtra market happens to price this commodity.
    return;
  }

  const body = compareBody(
    { originLocation: "Malegaon" },
    [marketIds[0] ?? "", withoutTomato],
    commodityId,
  );
  const { status, raw } = await postCompareBody(body);

  assert.notEqual(status, 200);
  assert.match(raw, /NO_PRICE_OBSERVATION|PRICE_SELECTION_AMBIGUOUS/);
});

test("a destination with unresolved coordinates fails on the destination", async () => {
  const { commodityId, marketIds } = tomatoDestinations();

  await assert.rejects(
    async () =>
      await calculateRouteEconomics({
        origin: requireResolved("Malegaon"),
        destinationMarketId: UNRESOLVED_MARKET,
        commodityId,
        quantityKg: 20_000,
      }),
    (error: unknown) =>
      error instanceof RouteEconomicsError &&
      (error.code === "UNRESOLVED_MARKET" ||
        error.code === "NO_PRICE_OBSERVATION"),
  );

  assert.ok(marketIds.length >= 2);
});

test("the compare API rejects an ambiguous or missing origin", async () => {
  const { commodityId, marketIds } = tomatoDestinations();

  const neither = await postCompareBody({
    commodityId,
    quantityKg: 20_000,
    quantityUnit: "kg",
    destinationMarketIds: marketIds,
  });
  assert.notEqual(neither.status, 200);

  const both = await postCompareBody({
    originMarketId: NASIK,
    originLocation: "Malegaon",
    commodityId,
    quantityKg: 20_000,
    quantityUnit: "kg",
    destinationMarketIds: marketIds,
  });
  assert.notEqual(both.status, 200);
});

test("an invalid origin fails with ORIGIN_UNAVAILABLE, not a market error", async () => {
  const { commodityId, marketIds } = tomatoDestinations();
  const { status, raw } = await postCompareBody(
    compareBody({ originLocation: "Nowhereville Xyz" }, marketIds, commodityId),
  );

  assert.notEqual(status, 200);
  assert.match(raw, /ORIGIN_UNAVAILABLE/);
  assert.equal(raw.includes("NO_PRICE_OBSERVATION"), false);
});

// ---------------------------------------------------------------------------
// Regression: the Nashik onion journey is unchanged
// ---------------------------------------------------------------------------

test("the Nashik onion golden journey still works", async () => {
  const comparison = await compareRouteDestinations({
    originMarketId: NASIK,
    commodityId: ONION_RED,
    quantityKg: 10_000,
    destinationMarketIds: [LASALGAON, SINNER],
    priceSelection: { field: "modal", grade: "Local" },
  });

  assert.equal(comparison.verification.passed, true);
  assert.equal(comparison.request.originMarketId, NASIK);
  assert.equal(comparison.request.origin, undefined);

  const artifact = createDecisionArtifact({ comparison });
  assert.equal(verifyDecisionArtifact(artifact).passed, true);
  assert.equal(artifact.verification.checks.length, 18);
});

test("corrected named market origin is generation-aware", () => {
  const current = resolveOriginLocation("APMC Dhamngaon-Railway");
  const previous = resolveOriginLocation("APMC Dhamngaon-Railway", { locationGeneration: "2026-12-16T07:37:15.910Z" });
  assert.equal(current.status, "resolved");
  assert.equal(previous.status, "resolved");
  if (current.status !== "resolved" || previous.status !== "resolved") throw new Error("unreachable");
  assert.equal(current.origin.latitude, 20.7857563);
  assert.equal(current.origin.longitude, 78.1400186);
  assert.equal(current.origin.coordinatePrecision, "town_centroid");
  assert.equal(previous.origin.latitude, 21.3481232);
  assert.equal(previous.origin.coordinatePrecision, "administrative_centroid");
});

test("submarket origins use locality proxies and retain the prior generation", () => {
  for (const [query, latitude, longitude] of [
    ["Lasalgaon(Niphad)", 20.0796924, 74.1071124],
    ["Lasalgaon(Vinchur)", 20.1053152, 74.2252387],
    ["Pimpalgaon Baswant(Saykheda)", 20.0161966, 74.0090789],
  ] as const) {
    const now = resolveOriginLocation(query);
    const old = resolveOriginLocation(query, { locationGeneration: "2026-12-16T07:49:42.868Z" });
    assert.equal(now.status, "resolved");
    assert.equal(old.status, "resolved");
    if (now.status !== "resolved" || old.status !== "resolved") throw new Error("unreachable");
    assert.deepEqual([now.origin.latitude, now.origin.longitude], [latitude, longitude]);
    assert.notDeepEqual([now.origin.latitude, now.origin.longitude], [old.origin.latitude, old.origin.longitude]);
    assert.equal(now.origin.coordinatePrecision, "town_centroid");
  }
  const previouslyCorrected = resolveOriginLocation("APMC Dhamngaon-Railway", { locationGeneration: "2026-12-16T07:49:42.868Z" });
  assert.equal(previouslyCorrected.status, "resolved");
  if (previouslyCorrected.status === "resolved") assert.equal(previouslyCorrected.origin.latitude, 20.7857563);
});
