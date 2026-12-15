import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { GET as getSources } from "../app/api/sources/route.ts";
import { SourcesResponseSchema } from "../app/api/sources/route.ts";
import { bundledMarketRepository } from "../lib/market/repository.ts";
import { maharashtraRepository } from "../lib/market/maharashtra.ts";
const marketRepository = maharashtraRepository(bundledMarketRepository);
import { assumptionRegistry } from "../lib/economics/assumptions.ts";
import { parseMarketLocationRegistry } from "../lib/geo/market-locations.ts";
import marketLocationsJson from "../data/market-locations.json" with {
  type: "json",
};
import {
  DECISION_ARTIFACT_VERSION,
  createDecisionArtifact,
} from "../lib/decision/artifact.ts";
import { compareRouteDestinations } from "../lib/economics/compare.ts";
import {
  COMPARISON_OBJECTIVE,
  COMPARISON_TIE_BREAKER_POLICY,
} from "../lib/economics/compare.ts";
import {
  SCENARIO_BREAK_EVEN_FREIGHT_POLICY,
  SCENARIO_BREAK_EVEN_PRICE_POLICY,
} from "../lib/economics/scenario.ts";

const SOURCES_SOURCE = readFileSync(
  new URL("../app/sources/page.tsx", import.meta.url),
  "utf8",
)
  .replace(/\r\n/g, "\n")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/(^|[^:])\/\/.*$/gm, "$1");

const NASIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const JAMKHED = "mkt-maharashtra-ahilyanagar-apmc-jamkhed-33b4b499b2";
const ONION_RED = "cmd-onion-red-4d86651905";

async function sourcesResponse() {
  const response = await getSources();
  const body = (await response.json()) as unknown;
  assert.equal(response.status, 200);
  return SourcesResponseSchema.parse(body);
}

function multiGradeJamkhedRedGram() {
  const jamkhed = marketRepository.getMarketById(JAMKHED);
  const redGram = marketRepository
    .listCommodities()
    .find(
      (commodity) =>
        commodity.name.toLowerCase().includes("red gram") &&
        (() => {
          try {
            return (
              marketRepository.getGradesForMarketCommodity(
                jamkhed.id,
                commodity.id,
              ).length > 1
            );
          } catch {
            return false;
          }
        })(),
    );
  assert.ok(jamkhed);
  assert.ok(redGram);
  const grades = marketRepository.getGradesForMarketCommodity(
    jamkhed.id,
    redGram.id,
  );
  assert.ok(grades.includes("FAQ"));
  assert.ok(grades.includes("Non-FAQ"));
  return { jamkhed, redGram, grades };
}

async function artifact() {
  const comparison = await compareRouteDestinations({
    originMarketId: NASIK,
    commodityId: ONION_RED,
    quantityKg: 10_000,
    destinationMarketIds: [
      "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b",
      "mkt-maharashtra-nashik-apmc-sinner-baea073944",
    ],
    priceSelection: { field: "modal", grade: "Local" },
  });
  return createDecisionArtifact({
    comparison,
    createdAt: marketRepository.getSnapshotMetadata().capturedAt,
  });
}

// ---------------------------------------------------------------------------
// Snapshot metadata and methodology
// ---------------------------------------------------------------------------

test("snapshot metadata matches validated repository", async () => {
  const response = await sourcesResponse();
  const metadata = marketRepository.getSnapshotMetadata();

  assert.equal(response.snapshot.schemaVersion, metadata.schemaVersion);
  assert.equal(response.snapshot.rowCount, metadata.rowCount);
  assert.equal(response.snapshot.marketCount, metadata.marketCount);
  assert.equal(response.snapshot.commodityCount, metadata.commodityCount);
});

test("source publisher is displayed from repository", async () => {
  const response = await sourcesResponse();
  const source = marketRepository.getSourceMetadata();

  assert.equal(response.source.publisher, source.publisher);
  assert.equal(response.provenance.sourcePayloadSha256, source.hash);
});

test("source URL is displayed from repository", async () => {
  const response = await sourcesResponse();
  const source = marketRepository.getSourceMetadata();

  assert.equal(response.source.url, source.url);
  assert.equal(response.source.id, source.id);
});

test("snapshot captured timestamp is displayed", async () => {
  const response = await sourcesResponse();
  const metadata = marketRepository.getSnapshotMetadata();

  assert.equal(response.snapshot.capturedAt, metadata.capturedAt);
});

test("source updated timestamp is displayed", async () => {
  const response = await sourcesResponse();
  const metadata = marketRepository.getSnapshotMetadata();

  assert.equal(response.snapshot.sourceUpdatedAt, metadata.sourceUpdatedAt);
  assert.equal(response.source.publishedOrUpdatedAt, metadata.sourceUpdatedAt);
});

test("snapshot SHA is displayed and matches repository", async () => {
  const response = await sourcesResponse();
  const metadata = marketRepository.getSnapshotMetadata();

  assert.equal(response.snapshot.sha256, metadata.sha256);
  assert.equal(response.provenance.snapshotSha256, metadata.sha256);
});

test("source payload hash metadata is displayed", async () => {
  const response = await sourcesResponse();
  const source = marketRepository.getSourceMetadata();

  assert.equal(response.source.hash, source.hash);
  assert.equal(response.provenance.sourcePayloadHashVerifiedAtLoad, true);
});

test("snapshot counts match repository and derived observations", async () => {
  const response = await sourcesResponse();
  const observations = marketRepository.getPriceObservations();
  const grades = new Set(observations.map((row) => row.grade));

  assert.equal(response.counts.priceObservations, observations.length);
  assert.equal(response.counts.markets, marketRepository.listMarkets().length);
  assert.equal(
    response.counts.commodities,
    marketRepository.listCommodities().length,
  );
  assert.equal(response.counts.grades, grades.size);
});

test("observation date coverage is displayed", async () => {
  const response = await sourcesResponse();
  const dates = [
    ...new Set(
      marketRepository.getPriceObservations().map((observation) => observation.date),
    ),
  ].sort();

  assert.deepEqual(response.coverage.observationDates, dates);
  assert.equal(response.coverage.firstObservationDate, dates[0]);
  assert.equal(response.coverage.lastObservationDate, dates.at(-1));
});

test("ingestion methodology is displayed", async () => {
  const response = await sourcesResponse();
  const source = marketRepository.getSourceMetadata();

  assert.equal(response.methodology.ingestionMethod, source.method);
  assert.equal(response.methodology.hashAlgorithm, "sha256");
  assert.match(SOURCES_SOURCE, /Official source → fetch → validate → normalize/);
  assert.match(SOURCES_SOURCE, /immutable validated\s+snapshot/);
});

test("rejected row count is not invented", async () => {
  const response = await sourcesResponse();
  assert.equal(response.snapshot.rowCount, marketRepository.getPriceObservations().length);
  assert.match(SOURCES_SOURCE, /Not recorded in validated snapshot/);
  assert.equal(SOURCES_SOURCE.includes("Fetched rows: 17"), false);
});

test("multi-grade Jamkhed red gram example is derived from repository", () => {
  const { redGram, grades } = multiGradeJamkhedRedGram();
  assert.equal(grades.length, 2);
  assert.equal(redGram.name.includes("Red gram"), true);
  assert.match(SOURCES_SOURCE, /red gram/);
  assert.match(SOURCES_SOURCE, /getGradesForMarketCommodity/);
  assert.equal(SOURCES_SOURCE.includes("FAQ"), false);
  assert.equal(SOURCES_SOURCE.includes("Non-FAQ"), false);
});

// ---------------------------------------------------------------------------
// Assumptions and scope
// ---------------------------------------------------------------------------

test("all current assumptions are rendered from the registry", () => {
  assert.equal(assumptionRegistry.assumptions.length, 12);
  assert.match(SOURCES_SOURCE, /assumptionRegistry\.assumptions/);
  assert.match(SOURCES_SOURCE, /assumptions\.map\(/);
  assert.match(
    SOURCES_SOURCE,
    /description=\{`All \$\{formatCount\(assumptions\.length\)\} validated economic assumptions/,
  );
});

test("assumption evidence kinds are explicit", () => {
  const kinds = new Set(
    assumptionRegistry.assumptions.map((assumption) => assumption.evidenceKind),
  );
  assert.ok(kinds.has("official_market_schedule"));
  assert.ok(kinds.has("official_benchmark"));
  assert.ok(kinds.has("model_assumption"));

  assert.match(SOURCES_SOURCE, /Official market schedule/);
  assert.match(SOURCES_SOURCE, /Official benchmark/);
  assert.match(SOURCES_SOURCE, /Model assumption/);
});

test("supervision 5 bps is labelled model rate, not statutory ceiling", () => {
  const supervision = assumptionRegistry.assumptions.find(
    (assumption) => assumption.id === "supervision-cost-maharashtra-apmc",
  );
  assert.ok(supervision);
  assert.equal(supervision.value, 5);
  assert.equal(supervision.range?.max, 10);

  assert.match(SOURCES_SOURCE, /Applied model rate:/);
  assert.match(SOURCES_SOURCE, /Statutory ceiling:/);
  assert.equal(
    SOURCES_SOURCE.includes("5 bps statutory ceiling"),
    false,
    "5 bps must not be called the statutory ceiling",
  );
});

test("supervision statutory ceiling is disclosed separately", () => {
  assert.match(SOURCES_SOURCE, /supervision\.range\?\.max/);
  assert.match(SOURCES_SOURCE, /Maharashtra APMC supervision/);
});

test("Lasalgaon schedule scope is explicit", () => {
  const scoped = assumptionRegistry.assumptions.filter((assumption) =>
    /lasalgaon/i.test(assumption.appliesTo),
  );
  assert.ok(scoped.length > 0);

  assert.match(
    SOURCES_SOURCE,
    /Lasalgaon APMC\s+market schedule and are reused as model assumptions where\s+destination-specific commercial cost data is unavailable\./,
  );
  assert.match(SOURCES_SOURCE, /lasalgaonScoped\.map\(/);
  assert.match(
    SOURCES_SOURCE,
    /does not imply that Sinner(&apos;|')s 4% commission is an observed\s+Sinner charge/,
  );
  assert.match(
    SOURCES_SOURCE,
    /Chandwad has observed Lasalgaon hamali/,
  );
});

test("buyer borne costs are shown separately from seller net", () => {
  const buyerBorne = assumptionRegistry.assumptions.filter(
    (assumption) => assumption.costBearer === "buyer_trader",
  );
  assert.ok(buyerBorne.length > 0);

  assert.match(SOURCES_SOURCE, /Buyer borne costs/);
  assert.match(SOURCES_SOURCE, /excluded from seller net realization/);
  assert.match(SOURCES_SOURCE, /Not deducted from seller net/);
});

test("freight is described as benchmark assumption", () => {
  const freight = assumptionRegistry.assumptions.find(
    (assumption) => assumption.id === "road-freight-national-benchmark",
  );
  assert.ok(freight);
  assert.equal(freight.evidenceKind, "official_benchmark");
  assert.match(SOURCES_SOURCE, /Freight rate is a benchmark assumption/);
  assert.match(SOURCES_SOURCE, /Haversine great-circle distance/);
});

test("Haversine distance disclosure says estimate, not road routing", () => {
  assert.match(
    SOURCES_SOURCE,
    /Current route distance is Haversine great-circle distance\. It is an\s+estimate of straight-line distance, not a road routing distance\./,
  );
  assert.match(SOURCES_SOURCE, /No runtime routing API is called\./);
  assert.match(SOURCES_SOURCE, /Estimated distance/);
});

// ---------------------------------------------------------------------------
// Artifact, coverage, limitations, structure, determinism
// ---------------------------------------------------------------------------

test("Decision Artifact version and policy binding are disclosed", () => {
  assert.equal(DECISION_ARTIFACT_VERSION, "1.1.0");
  assert.match(SOURCES_SOURCE, /DECISION_ARTIFACT_VERSION/);
  assert.match(
    SOURCES_SOURCE,
    /Objective and tie breaker policy are identity bound, so policy changes\s+produce a different id\./,
  );
  assert.match(SOURCES_SOURCE, /DECISION_ID_ALGORITHM/);
  assert.equal(
    SOURCES_SOURCE.includes("mpd1_"),
    false,
    "no random decision id displayed",
  );
});

test("objective and tie breaker policy come from comparison definitions", () => {
  assert.equal(COMPARISON_OBJECTIVE, "maximize_seller_net_realization");
  assert.deepEqual([...COMPARISON_TIE_BREAKER_POLICY], [
    "higher_net_realization_paise",
    "higher_net_paise_per_kg",
    "lower_seller_borne_cost_paise",
    "shorter_distance_metres",
    "ascending_destination_market_id",
  ]);
  assert.match(SOURCES_SOURCE, /COMPARISON_OBJECTIVE/);
  assert.match(SOURCES_SOURCE, /COMPARISON_TIE_BREAKER_POLICY/);
});

test("coordinate coverage is rendered from location registry", async () => {
  const registry = parseMarketLocationRegistry(marketLocationsJson);
  const markets = marketRepository.listMarkets();
  const maharashtraMarkets = markets.filter(
    (market) => market.state === "Maharashtra",
  );
  const resolvedMaharashtra = registry.locations.filter(
    (location) => location.state === "Maharashtra",
  );
  const unresolvedMaharashtra = registry.coverage.unresolvedMarkets.filter(
    (market) => market.state === "Maharashtra",
  );

  assert.equal(resolvedMaharashtra.length + unresolvedMaharashtra.length, markets.length);
  assert.equal(
    resolvedMaharashtra.length + unresolvedMaharashtra.length,
    markets.length,
  );
  assert.equal(maharashtraMarkets.length, 183);
  assert.equal(resolvedMaharashtra.length, 173);
  assert.equal(unresolvedMaharashtra.length, 10);

  assert.match(SOURCES_SOURCE, /maharashtraMarkets\.length/);
  assert.match(SOURCES_SOURCE, /resolvedMaharashtra\.length/);
  assert.match(SOURCES_SOURCE, /unresolvedMaharashtra\.length/);
});

test("unresolved Maharashtra markets stay unresolved", () => {
  const registry = parseMarketLocationRegistry(marketLocationsJson);
  const unresolved = registry.coverage.unresolvedMarkets.filter(
    (market) => market.state === "Maharashtra",
  );

  assert.equal(unresolved.length, 10);
  assert.deepEqual(
    [...new Set(unresolved.map((market) => market.reason))],
    ["no_defensible_coordinate_match"],
  );
  assert.match(SOURCES_SOURCE, /unresolvedMaharashtra\.map\(/);
});

test("OSM attribution and cached geocoding are disclosed", () => {
  const registry = parseMarketLocationRegistry(marketLocationsJson);
  assert.equal(registry.sourceMetadata.runtimeGeocoding, false);
  assert.equal(registry.sourceMetadata.geocoder, "Nominatim");
  assert.equal(
    registry.sourceMetadata.publisher,
    "OpenStreetMap contributors",
  );
  assert.match(SOURCES_SOURCE, /sourceMetadata\.publisher/);
  assert.match(SOURCES_SOURCE, /Runtime geocoding\s+is disabled\./);
});

test("storage sentinel limitation is disclosed", () => {
  const storage = assumptionRegistry.assumptions.find(
    (assumption) => assumption.id === "storage-cost-configurable",
  );
  assert.ok(storage);
  assert.equal(storage.value, 0);
  assert.match(
    SOURCES_SOURCE,
    /Storage sentinel may mean storage cost is not quantified\./,
  );
});

test("sources page makes no live or prediction claim", () => {
  // The page now documents an on-demand refresh, so the honest claim is that
  // the snapshot is captured rather than a live feed. It must still refuse to
  // present itself as live, real time, or streaming.
  assert.match(
    SOURCES_SOURCE,
    /It is not a live feed, not real\s+time, and not streaming\./,
  );
  assert.match(SOURCES_SOURCE, /It is not\s+a\s+prediction\./);
  assert.match(SOURCES_SOURCE, /There is no predictive price forecasting\./);
  assert.equal(
    SOURCES_SOURCE.includes("does not\n          perform runtime market-price fetching"),
    false,
    "the page must not claim runtime refresh is impossible",
  );
  assert.match(
    SOURCES_SOURCE,
    /never described as today(?:'|&apos;)s\s+data/,
    "the page must state that data is never described as today's data",
  );
});

test("sources page does not hardcode provenance facts", () => {
  for (const forbidden of [
    "758eadea",
    "e658dd2e",
    "2026-12-11T14:44:38.907Z",
    "2026-12-11T14:00:49Z",
    "Ministry of Agriculture",
    "183",
    "173",
    "1678",
    "1851",
    "854",
    "17357",
    "378",
    "400",
    "340",
    "270",
    "487",
    "5 bps",
    "10 bps",
  ]) {
    assert.equal(SOURCES_SOURCE.includes(forbidden), false, forbidden);
  }

  assert.equal(
    /mkt-[a-z]+-[a-z0-9-]{10,}/.test(SOURCES_SOURCE),
    false,
  );
  assert.equal(
    /cmd-[a-z]+-[a-z-]{4,}/.test(SOURCES_SOURCE),
    false,
  );
  assert.equal(
    /obs-[a-z0-9]{10,}/.test(SOURCES_SOURCE),
    false,
  );
  assert.equal(SOURCES_SOURCE.includes("api.data.gov.in"), false);
  assert.equal(
    /APMC [A-Z]/.test(SOURCES_SOURCE),
    false,
    "specific market names are not hardcoded",
  );
  assert.equal(SOURCES_SOURCE.includes("openstreetmap"), false);
});

test("sources page performs no runtime external fetch or geocoding", () => {
  assert.equal(SOURCES_SOURCE.includes("fetch("), false);
  assert.equal(SOURCES_SOURCE.toLowerCase().includes("nominatim"), false);
  assert.equal(SOURCES_SOURCE.toLowerCase().includes("openstreetmap"), false);
  assert.match(SOURCES_SOURCE, /sourceMetadata\.publisher/);
});

test("sources page is semantically structured", () => {
  assert.match(SOURCES_SOURCE, /<PageHeader/);
  assert.match(SOURCES_SOURCE, /<Panel/);
  assert.match(SOURCES_SOURCE, /<table/);
  assert.match(SOURCES_SOURCE, /<caption/);
  assert.match(SOURCES_SOURCE, /scope="col"/);
  assert.match(SOURCES_SOURCE, /<details/);
  assert.match(SOURCES_SOURCE, /<summary/);
  // Snapshot freshness component is the only dynamic status surface.
  assert.match(SOURCES_SOURCE, /SnapshotStatusBadge/);
});

test("sources page responsive structure prevents page-level overflow", () => {
  assert.match(SOURCES_SOURCE, /overflow-x-auto/);
  assert.match(SOURCES_SOURCE, /min-w-\[720px\]/);
  assert.match(SOURCES_SOURCE, /min-w-\[860px\]/);
  assert.match(SOURCES_SOURCE, /min-w-\[1040px\]/);
  assert.match(SOURCES_SOURCE, /break-all/);
  assert.match(SOURCES_SOURCE, /grid grid-cols-1/);
});

test("repeated sources responses are deterministic", async () => {
  const first = await sourcesResponse();
  const second = await sourcesResponse();
  assert.equal(JSON.stringify(first), JSON.stringify(second));
});

// ---------------------------------------------------------------------------
// Cross-layer reconciliation
// ---------------------------------------------------------------------------

test("cross layer: sources API, repository, locations, and artifact agree", async () => {
  const response = await sourcesResponse();
  const metadata = marketRepository.getSnapshotMetadata();
  const registry = parseMarketLocationRegistry(marketLocationsJson);
  const decisionArtifact = await artifact();

  assert.equal(
    response.snapshot.sha256,
    decisionArtifact.provenance.snapshot.sha256,
  );
  assert.equal(
    response.snapshot.capturedAt,
    decisionArtifact.provenance.snapshot.capturedAt,
  );
  assert.equal(
    response.source.id,
    decisionArtifact.provenance.snapshot.sourceId,
  );
  assert.equal(
    response.source.url,
    decisionArtifact.provenance.snapshot.sourceUrl,
  );
  assert.equal(
    response.source.dataset,
    decisionArtifact.provenance.snapshot.sourceDataset,
  );
  assert.equal(
    response.source.hash,
    decisionArtifact.provenance.snapshot.sourceHash,
  );
  assert.equal(
    metadata.sha256,
    decisionArtifact.provenance.snapshot.sha256,
  );

  assert.equal(
    registry.locations.filter(location => location.state === "Maharashtra").length + registry.coverage.unresolvedMarkets.filter(market => market.state === "Maharashtra").length,
    response.snapshot.marketCount,
  );
  assert.equal(registry.sourceMetadata.runtimeGeocoding, false);

  for (const assumption of decisionArtifact.rankedCandidates[0].route
    .assumptions.used) {
    const registered = assumptionRegistry.assumptions.find(
      (candidate) =>
        candidate.id === assumption.id && candidate.version === assumption.version,
    );
    assert.ok(registered, `${assumption.id}@${assumption.version}`);
  }

  assert.equal(assumptionRegistry.assumptions.length, 12);
  assert.equal(
    SCENARIO_BREAK_EVEN_PRICE_POLICY,
    "minimal_integer_price_meeting_target",
  );
  assert.equal(
    SCENARIO_BREAK_EVEN_FREIGHT_POLICY,
    "maximal_integer_freight_meeting_target",
  );
});