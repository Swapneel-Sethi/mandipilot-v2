import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  MARKET_LOCATION_SCHEMA_VERSION,
  MarketLocationRegistrySchema,
  ADMINISTRATIVE_PRECISION_GENERATION,
  reportedMarketCoordinatePrecision,
  type MarketLocationRegistry,
} from "../lib/geo/market-locations.ts";
import { MarketSnapshotSchema } from "../lib/market/snapshot-schema.ts";

function readRegistry(): MarketLocationRegistry {
  return MarketLocationRegistrySchema.parse(
    JSON.parse(
      readFileSync(
        path.join(process.cwd(), "data", "market-locations.json"),
        "utf8",
      ),
    ),
  );
}

const snapshot = MarketSnapshotSchema.parse(
  JSON.parse(
    readFileSync(
      path.join(process.cwd(), "data", "market-snapshot.json"),
      "utf8",
    ),
  ),
);

const registry = readRegistry();

function cloneRegistry(): MarketLocationRegistry {
  return structuredClone(registry);
}

test("location registry covers every snapshot market exactly once", () => {
  const resolvedIds = registry.locations.map((location) => location.marketId);
  const unresolvedIds = registry.coverage.unresolvedMarkets.map(
    (market) => market.marketId,
  );
  const allIds = [...resolvedIds, ...unresolvedIds];

  assert.equal(allIds.length, new Set(allIds).size);
  assert.equal(allIds.length, snapshot.markets.length);
  assert.equal(
    registry.coverage.snapshotMarketCount,
    snapshot.markets.length,
  );
  assert.equal(registry.schemaVersion, MARKET_LOCATION_SCHEMA_VERSION);

  const snapshotIds = new Set(snapshot.markets.map((market) => market.id));
  for (const id of allIds) {
    assert.ok(snapshotIds.has(id), `Unknown market id: ${id}`);
  }
});

test("coverage report reconciles resolved and unresolved counts", () => {
  const { coverage, locations } = registry;

  assert.equal(locations.length, coverage.resolvedMarketCount);
  assert.equal(
    coverage.resolvedMarketCount + coverage.unresolvedMarketCount,
    coverage.snapshotMarketCount,
  );
  assert.equal(
    coverage.unresolvedMarkets.length,
    coverage.unresolvedMarketCount,
  );

  const sum = (record: Record<string, number>): number =>
    Object.values(record).reduce((total, value) => total + value, 0);

  assert.equal(sum(coverage.resolvedBySource), coverage.resolvedMarketCount);
  assert.equal(sum(coverage.resolvedByPrecision), coverage.resolvedMarketCount);
  assert.equal(sum(coverage.unresolvedByReason), coverage.unresolvedMarketCount);
  assert.deepEqual(Object.keys(coverage.resolvedBySource), [
    "openstreetmap_nominatim",
  ]);
});

test("resolved locations are Maharashtra markets with valid OSM metadata", () => {
  for (const location of registry.locations) {
    assert.equal(location.state, "Maharashtra");
    assert.equal(location.source, "openstreetmap_nominatim");
    assert.ok(location.latitude >= -90 && location.latitude <= 90);
    assert.ok(location.longitude >= -180 && location.longitude <= 180);
    assert.equal(
      location.sourceUrl,
      `https://www.openstreetmap.org/${location.osmType}/${location.osmId}`,
    );
    assert.ok(Number.isFinite(Date.parse(location.capturedAt)));
    assert.ok(
      location.geocodingQuery.endsWith("Maharashtra, India"),
      `Unexpected query: ${location.geocodingQuery}`,
    );
    assert.ok(location.matchReason.length > 0);
  }
});

test("unresolved markets are explicit and correctly classified", () => {
  const snapshotById = new Map(
    snapshot.markets.map((market) => [market.id, market]),
  );

  for (const market of registry.coverage.unresolvedMarkets) {
    const snapshotMarket = snapshotById.get(market.marketId);
    assert.ok(snapshotMarket);
    assert.equal(market.canonicalMarketName, snapshotMarket.name);
    assert.equal(market.district, snapshotMarket.district);
    assert.equal(market.state, snapshotMarket.state);

    if (market.state === "Maharashtra") {
      assert.equal(market.reason, "no_defensible_coordinate_match");
    } else {
      assert.equal(market.reason, "outside_priority_scope");
    }
  }
});

test("golden demo Nashik markets are resolved to plausible coordinates", () => {
  const lasalgaon = registry.locations.find(
    (location) =>
      location.marketId ===
      "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b",
  );

  assert.ok(lasalgaon);
  assert.equal(lasalgaon.district, "Nashik");
  assert.ok(lasalgaon.latitude > 19.9 && lasalgaon.latitude < 20.4);
  assert.ok(lasalgaon.longitude > 74.0 && lasalgaon.longitude < 74.5);

  const nashikLocations = registry.locations.filter(
    (location) => location.district === "Nashik",
  );
  assert.ok(nashikLocations.length >= 10);
});

test("rejects out-of-range coordinates", () => {
  const invalid = cloneRegistry();
  const location = invalid.locations[0];
  assert.ok(location);
  location.latitude = 95;

  assert.equal(MarketLocationRegistrySchema.safeParse(invalid).success, false);
});

test("rejects duplicate market ids", () => {
  const invalid = cloneRegistry();
  const first = invalid.locations[0];
  const second = invalid.locations[1];
  assert.ok(first);
  assert.ok(second);

  invalid.locations[1] = structuredClone(first);

  assert.equal(MarketLocationRegistrySchema.safeParse(invalid).success, false);
});

test("rejects a market listed as both resolved and unresolved", () => {
  const invalid = cloneRegistry();
  const location = invalid.locations[0];
  const unresolved = invalid.coverage.unresolvedMarkets[0];
  assert.ok(location);
  assert.ok(unresolved);

  unresolved.marketId = location.marketId;

  assert.equal(MarketLocationRegistrySchema.safeParse(invalid).success, false);
});

test("rejects mismatched coverage counts", () => {
  const invalid = cloneRegistry();
  invalid.coverage.resolvedMarketCount += 1;

  assert.equal(MarketLocationRegistrySchema.safeParse(invalid).success, false);
});

test("rejects source metadata that permits runtime geocoding", () => {
  const invalid = cloneRegistry();
  invalid.sourceMetadata.runtimeGeocoding = true as never;

  assert.equal(MarketLocationRegistrySchema.safeParse(invalid).success, false);

  const tooFast = cloneRegistry();
  tooFast.sourceMetadata.requestIntervalMs = 500;

  assert.equal(MarketLocationRegistrySchema.safeParse(tooFast).success, false);
});

test("legacy administrative OSM boundaries are not reported as town centroids in current routes", () => {
  const boundary = registry.locations.filter(location => location.matchReason.includes("Nominatim boundary/administrative result"));
  assert.equal(boundary.length, 78);
  for (const location of boundary) {
    assert.equal(reportedMarketCoordinatePrecision(location, "2026-12-15T22:29:39.112Z"), "town_centroid");
    assert.equal(reportedMarketCoordinatePrecision(location, ADMINISTRATIVE_PRECISION_GENERATION), "administrative_area_centroid");
  }
  for (const location of registry.locations.filter(location => !boundary.includes(location))) {
    assert.equal(reportedMarketCoordinatePrecision(location, ADMINISTRATIVE_PRECISION_GENERATION), location.coordinatePrecision);
  }
});
