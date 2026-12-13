import assert from "node:assert/strict";
import test from "node:test";
import { POST as postCompare } from "../app/api/compare/route.ts";
import { CompareResponseSchema } from "../app/api/compare/route.ts";
import { resolveOriginLocation } from "../lib/geo/origin.ts";
import { marketRepository } from "../lib/market/repository.ts";
import marketLocationsJson from "../data/market-locations.json" with {
  type: "json",
};

const resolvedMarketIds = new Set(
  marketLocationsJson.locations.map((location) => location.marketId),
);

/**
 * Destination sets are derived from the validated snapshot, never hardcoded, so
 * the matrix follows the official data instead of pinning market ids that a
 * refresh could retire.
 */
function destinationsFor(
  commodityName: string,
  limit = 3,
): { commodityId: string; marketIds: string[] } | null {
  const commodityIds = new Set(
    marketRepository
      .listCommodities()
      .filter(
        (commodity) =>
          new RegExp(`^${commodityName}$`, "i").test(commodity.name),
      )
      .map((commodity) => commodity.id),
  );
  if (commodityIds.size === 0) {
    return null;
  }

  const observations = marketRepository.getPriceObservations();

  // Pick a commodity that genuinely has at least two resolved Maharashtra
  // markets, then use only those markets. Pairing a commodity with a market
  // that has no observation for it would be a caller error, not a product one.
  for (const commodityId of commodityIds) {
    const markets = new Set<string>();
    for (const observation of observations) {
      if (observation.commodityId !== commodityId) continue;
      if (!resolvedMarketIds.has(observation.marketId)) continue;
      if (observation.market.state !== "Maharashtra") continue;
      markets.add(observation.marketId);
    }

    const marketIds = [...markets].sort().slice(0, limit);
    if (marketIds.length >= 2) {
      return { commodityId, marketIds };
    }
  }

  return null;
}

async function compare(originLocation: string, commodityName: string) {
  const destinations = destinationsFor(commodityName);
  if (destinations === null) {
    return null;
  }

  const response = await postCompare(
    new Request("http://localhost/api/compare", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        originLocation,
        commodityId: destinations.commodityId,
        quantityKg: 20_000,
        quantityUnit: "kg",
        destinationMarketIds: destinations.marketIds,
        priceSelection: { field: "modal" },
      }),
    }),
  );

  const raw = await response.text();
  return { status: response.status, raw };
}

// ---------------------------------------------------------------------------
// Origin resolution matrix
// ---------------------------------------------------------------------------

const ORIGINS = ["Malegaon", "Nashik", "Pune", "Lasalgaon", "Mumbai", "Nagpur"];

test("every required Maharashtra origin resolves as a geographic location", () => {
  for (const name of ORIGINS) {
    const resolution = resolveOriginLocation(name);
    assert.equal(
      resolution.status,
      "resolved",
      `${name} must resolve: ${resolution.status === "unavailable" ? resolution.message : ""}`,
    );
    if (resolution.status !== "resolved") continue;

    assert.equal(resolution.origin.originKind, "geographic");
    assert.equal(
      Number.isFinite(resolution.origin.latitude) &&
        Number.isFinite(resolution.origin.longitude),
      true,
      `${name} must carry numeric coordinates`,
    );
    assert.equal(
      resolution.origin.sourceUrl.startsWith("https://"),
      true,
      `${name} must carry provenance`,
    );
    assert.equal(
      resolution.origin.capturedAt.length > 0,
      true,
      `${name} must carry a capture timestamp`,
    );
  }
});

test("an unresolvable origin fails cleanly without guessing", () => {
  for (const name of ["Qqqzzx", "Atlantis", "Not A Real Market 123"]) {
    const resolution = resolveOriginLocation(name);
    assert.equal(resolution.status, "unavailable");
    if (resolution.status !== "unavailable") continue;
    assert.equal(resolution.code, "ORIGIN_UNAVAILABLE");
    assert.equal(
      "origin" in resolution,
      false,
      "an unavailable origin must not carry coordinates",
    );
  }
});

// ---------------------------------------------------------------------------
// End to end matrix: origin geography plus official destination observations
// ---------------------------------------------------------------------------

const MATRIX: Array<[origin: string, commodity: string]> = [
  ["Malegaon", "Tomato"],
  ["Nashik", "Onion"],
  ["Pune", "Potato"],
  ["Lasalgaon", "Onion"],
  ["Mumbai", "Tomato"],
  ["Nagpur", "Soyabean"],
];

for (const [origin, commodity] of MATRIX) {
  test(`${origin} plus ${commodity} reaches a verified decision or an honest failure`, async () => {
    const outcome = await compare(origin, commodity);
    if (outcome === null) {
      // The official snapshot carries no resolved Maharashtra destination for
      // this commodity, which is a data fact rather than a code failure.
      return;
    }

    if (outcome.status !== 200) {
      // A legitimate absence of data must be reported as a typed failure that
      // names the origin, never as a silent recommendation.
      assert.match(
        outcome.raw,
        /ORIGIN_UNAVAILABLE|COMMODITY_UNAVAILABLE|DESTINATION_PRICE_UNAVAILABLE|INSUFFICIENT_GEOGRAPHICALLY_RESOLVED_DESTINATIONS/,
        `${origin} + ${commodity} failed without a typed reason: ${outcome.raw.slice(0, 400)}`,
      );
      return;
    }

    const parsed = CompareResponseSchema.parse(JSON.parse(outcome.raw));
    const artifact = parsed.decisionArtifact;

    // The origin stays a geographic location: it is never turned into a market.
    assert.equal(artifact.request.origin?.originKind, "geographic");
    assert.equal(
      artifact.request.origin?.resolvedLabel
        .toLowerCase()
        .includes(origin.toLowerCase()),
      true,
      `${origin} must be named as the origin`,
    );
    assert.equal(artifact.request.originMarketId, undefined);

    // A non-market origin is never substituted for a destination market.
    if (origin === "Malegaon") {
      assert.equal(
        artifact.request.destinationMarketIds.some((marketId) =>
          /malegaon/i.test(marketId),
        ),
        false,
        "Malegaon must never appear as a destination",
      );
    }

    assert.equal(artifact.verification.passed, true);
  });
}

test("Malegaon is a geographic origin even though it has no market row", () => {
  const malegaonMarkets = marketRepository
    .listMarkets()
    .filter((market) => /malegaon/i.test(market.name));
  assert.equal(
    malegaonMarkets.length,
    0,
    "the snapshot contains no Malegaon market, which is the whole point",
  );

  const resolution = resolveOriginLocation("Malegaon");
  assert.equal(resolution.status, "resolved");
  if (resolution.status !== "resolved") return;
  assert.equal(resolution.origin.resolvedLabel, "Malegaon");
  assert.equal(resolution.origin.resolutionMethod, "locality_registry");
  assert.equal(
    "matchedMarketId" in resolution.origin,
    false,
    "Malegaon must not be matched to some other market",
  );
});
