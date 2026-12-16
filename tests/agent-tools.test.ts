import assert from "node:assert/strict";
import test from "node:test";
import { POST as postCompare } from "../app/api/compare/route.ts";
import { CompareResponseSchema } from "../app/api/compare/route.ts";
import {
  AGENT_TOOL_NAMES,
  executeAgentTool,
  listAgentTools,
} from "../lib/agent/tools.ts";
import { calculateRouteEconomics } from "../lib/economics/route.ts";
import { calculateScenario } from "../lib/economics/scenario.ts";
import { compareRouteDestinations } from "../lib/economics/compare.ts";
import { assumptionRegistry } from "../lib/economics/assumptions.ts";
import { bundledMarketRepository } from "../lib/market/repository.ts";
import { maharashtraRepository } from "../lib/market/maharashtra.ts";
const marketRepository = maharashtraRepository(bundledMarketRepository);
import { parseMarketLocationRegistry } from "../lib/geo/market-locations.ts";
import { LOCATION_GENERATED_AT } from "../lib/geo/supplemental-market-locations.ts";
import { economicsContext } from "../lib/economics/context.ts";
import marketLocationsJson from "../data/market-locations.json" with {
  type: "json",
};

const NASIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const JAMKHED = "mkt-maharashtra-ahilyanagar-apmc-jamkhed-33b4b499b2";
const SINNER = "mkt-maharashtra-nashik-apmc-sinner-baea073944";
const LASALGAON = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const ONION_RED = "cmd-onion-red-4d86651905";
const RED_GRAM = "cmd-red-gram-arhar-tur-whole-other-6c648ed535";
const SNAPSHOT_HASH =
  marketRepository.getSnapshotMetadata().sha256;

function parseOutput(execution: { output: string }): Record<string, unknown> {
  return JSON.parse(execution.output) as Record<string, unknown>;
}

function compareArgs(destinations: string[] = [LASALGAON, SINNER]) {
  return {
    originMarketId: NASIK,
    commodityId: ONION_RED,
    quantityKg: 10_000,
    destinationMarketIds: destinations,
    priceSelection: { field: "modal" as const, grade: "Local" },
  };
}

test("agent tool registry exposes exactly the approved MandiPilot tools", () => {
  assert.deepEqual([...AGENT_TOOL_NAMES], [
    "search_markets",
    "calculate_route",
    "compare_routes",
    "run_scenario",
    "get_assumptions",
    "get_provenance",
  ]);

  const tools = listAgentTools();
  assert.deepEqual(
    tools.map((tool) => tool.name),
    [...AGENT_TOOL_NAMES],
  );
  for (const tool of tools) {
    assert.equal(tool.type, "function");
    assert.ok(tool.description.length > 0);
    assert.equal(tool.parameters.type, "object");
    assert.equal(tool.parameters.additionalProperties, false);
  }
});

test("tool arguments are validated strictly", async () => {
  const oneDestination = await executeAgentTool("compare_routes", {
    ...compareArgs([SINNER]),
  });
  assert.equal(oneDestination.ok, false);

  const duplicate = await executeAgentTool("compare_routes", {
    ...compareArgs([SINNER, SINNER]),
  });
  assert.equal(duplicate.ok, false);

  const extraProperty = await executeAgentTool("get_assumptions", {
    unknown: true,
  });
  assert.equal(extraProperty.ok, false);

  const badPrice = await executeAgentTool("run_scenario", {
    originMarketId: NASIK,
    destinationMarketId: SINNER,
    commodityId: ONION_RED,
    quantityKg: 10_000,
    destinationPriceRupeesPerQtl: "2200.999",
  });
  assert.equal(badPrice.ok, false);
});

test("unknown tool names cannot execute application functions", async () => {
  const execution = await executeAgentTool("delete_snapshot", {});
  assert.equal(execution.ok, false);
  const parsed = parseOutput(execution);
  assert.equal(parsed.status, "error");
  const error = parsed.error as Record<string, unknown>;
  assert.equal(error.code, "UNKNOWN_TOOL");
  assert.equal(execution.display?.code, "UNKNOWN_TOOL");
});

test("search_markets returns only validated observations", async () => {
  const execution = await executeAgentTool("search_markets", {
    commodityId: ONION_RED,
    state: "Maharashtra",
    limit: 5,
  });
  assert.equal(execution.ok, true);
  const parsed = parseOutput(execution);
  assert.equal(parsed.status, "available");
  const rows = parsed.rows as Array<Record<string, unknown>>;
  assert.ok(rows.length <= 5);

  const repositoryRows = marketRepository.getPriceObservations();
  const byId = new Map(repositoryRows.map((row) => [row.id, row]));
  for (const row of rows) {
    const observed = byId.get(String(row.observationId));
    assert.ok(observed, "every returned row must exist in the repository");
    assert.equal(row.modalPaisePerQtl, observed.modalPaisePerQtl);
    assert.equal(row.grade, observed.grade);
  }
});

test("search_markets returns unavailable data without inventing rows", async () => {
  const execution = await executeAgentTool("search_markets", {
    commodityId: "cmd-not-real",
  });
  assert.equal(execution.ok, true);
  const parsed = parseOutput(execution);
  assert.equal(parsed.status, "unavailable");
  assert.equal(parsed.code, "COMMODITY_NOT_FOUND");
});

test("calculate_route returns the existing deterministic route result", async () => {
  const args = {
    originMarketId: NASIK,
    destinationMarketId: LASALGAON,
    commodityId: ONION_RED,
    quantityKg: 10_000,
    priceSelection: { field: "modal" as const, grade: "Local" },
  };
  const execution = await executeAgentTool("calculate_route", args);
  assert.equal(execution.ok, true);
  const parsed = parseOutput(execution);
  const expected = await calculateRouteEconomics(args);
  assert.equal(parsed.status, "available");
  assert.deepEqual(parsed.route, expected);
});

test("calculate_route reports unavailable instead of estimating", async () => {
  const execution = await executeAgentTool("calculate_route", {
    originMarketId: NASIK,
    destinationMarketId: "mkt-not-real",
    commodityId: ONION_RED,
    quantityKg: 10_000,
  });
  const parsed = parseOutput(execution);
  assert.equal(parsed.status, "unavailable");
  assert.equal(parsed.code, "UNKNOWN_MARKET");
});

test("compare_routes uses the deterministic engine and ranking", async () => {
  const execution = await executeAgentTool(
    "compare_routes",
    compareArgs([SINNER, LASALGAON]),
  );
  assert.equal(execution.ok, true);
  const parsed = parseOutput(execution);
  const expected = await compareRouteDestinations({
    originMarketId: NASIK,
    commodityId: ONION_RED,
    quantityKg: 10_000,
    destinationMarketIds: [SINNER, LASALGAON],
    priceSelection: { field: "modal" as const, grade: "Local" },
  });

  const ranked = parsed.rankedCandidates as Array<Record<string, unknown>>;
  const expectedRanked = expected.candidates.map((candidate) => candidate.route.destination.id);
  assert.deepEqual(
    ranked.map((candidate) => {
      const route = candidate.route as Record<string, unknown>;
      const destination = route.destination as Record<string, unknown>;
      return destination.id;
    }),
    expectedRanked,
  );

  const recommendation = parsed.recommendation as Record<string, unknown>;
  assert.deepEqual(recommendation, expected.recommendation);
  assert.equal(
    recommendation.destinationMarketId,
    expected.candidates[0]?.route.destination.id,
  );
});

test("compare_routes produces the same Decision Artifact as the direct API flow", async () => {
  const args = compareArgs([LASALGAON, SINNER]);
  const execution = await executeAgentTool("compare_routes", args);
  assert.equal(execution.ok, true);
  const agentParsed = parseOutput(execution);

  const response = await postCompare(
    new Request("http://localhost/api/compare", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        originMarketId: args.originMarketId,
        commodityId: args.commodityId,
        quantityKg: args.quantityKg,
        quantityUnit: "kg",
        destinationMarketIds: args.destinationMarketIds,
        priceSelection: args.priceSelection,
      }),
    }),
  );
  const body = (await response.json()) as unknown;
  assert.equal(response.status, 200);
  const apiParsed = CompareResponseSchema.parse(body);

  assert.equal(agentParsed.decisionId, apiParsed.decisionId);
  assert.deepEqual(
    agentParsed.decisionArtifact,
    apiParsed.decisionArtifact,
  );
  assert.equal(
    typeof agentParsed.decisionLink === "string" &&
      agentParsed.decisionLink === `/decision/${String(apiParsed.decisionId)}`,
    true,
  );
});

test("run_scenario returns the existing deterministic scenario result", async () => {
  const args = {
    originMarketId: NASIK,
    destinationMarketId: SINNER,
    commodityId: ONION_RED,
    quantityKg: 10_000,
    destinationPriceRupeesPerQtl: "2200.00",
    freightRupeesPerTonneKm: "4.00",
    storageDays: 30,
    priceSelection: { field: "modal" as const, grade: "Local" },
  };
  const execution = await executeAgentTool("run_scenario", args);
  assert.equal(execution.ok, true);
  const parsed = parseOutput(execution);

  const expected = await calculateScenario({
    baseline: {
      originMarketId: NASIK,
      destinationMarketId: SINNER,
      commodityId: ONION_RED,
      quantityKg: 10_000,
      priceSelection: { field: "modal" as const, grade: "Local" },
    },
    overrides: {
      destinationPricePaisePerQtl: 220_000,
      freightPaisePerTonneKm: 400,
      storageDays: 30,
    },
  });

  assert.deepEqual(parsed.scenario, expected.scenario);
  assert.deepEqual(parsed.deltas, expected.deltas);
  assert.deepEqual(parsed.breakEven, expected.breakEven);
});

test("get_assumptions returns the versioned registry", async () => {
  const execution = await executeAgentTool("get_assumptions", {});
  assert.equal(execution.ok, true);
  const parsed = parseOutput(execution);
  const assumptions = parsed.assumptions as Array<Record<string, unknown>>;

  assert.equal(parsed.registryVersion, assumptionRegistry.registryVersion);
  assert.equal(assumptions.length, 17);
  assert.equal(
    assumptions.length,
    assumptionRegistry.assumptions.length,
  );

  const supervision = assumptions.find(
    (assumption) => assumption.id === "supervision-cost-maharashtra-apmc",
  );
  assert.ok(supervision);
  assert.equal(supervision.evidenceKind, "model_assumption");
  assert.equal(supervision.value, 5);
});

test("get_provenance matches existing deterministic provenance structures", async () => {
  const execution = await executeAgentTool("get_provenance", {});
  assert.equal(execution.ok, true);
  const parsed = parseOutput(execution);

  const snapshot = marketRepository.getSnapshotMetadata();
  const source = marketRepository.getSourceMetadata();
  const registry = parseMarketLocationRegistry(marketLocationsJson);

  assert.deepEqual(parsed.snapshot, snapshot);
  assert.deepEqual(parsed.source, source);
  assert.equal(parsed.snapshotHashVerifiedAtLoad, true);
  assert.equal(parsed.sourcePayloadHashVerifiedAtLoad, false);

  const marketLocations = parsed.marketLocations as Record<string, unknown>;
  assert.equal(marketLocations.sourceId, registry.sourceMetadata.id);
  assert.equal(marketLocations.generatedAt, LOCATION_GENERATED_AT);
  assert.equal(marketLocations.resolvedMarketCount, economicsContext().locationByMarketId.size);
  assert.equal(marketLocations.unresolvedMarketCount, economicsContext().snapshot.markets.length - economicsContext().locationByMarketId.size);
  assert.equal(marketLocations.runtimeGeocoding, false);
});

test("JAMKHED RED_GRAM tool outputs preserve FAQ and NON_FAQ rows", async () => {
  const execution = await executeAgentTool("search_markets", {
    query: "Jamkhed",
    commodityId: RED_GRAM,
    grade: undefined,
    limit: 20,
  });
  assert.equal(execution.ok, true);
  const parsed = parseOutput(execution);
  const rows = parsed.rows as Array<Record<string, unknown>>;
  const jamkhed = rows.filter((row) => row.marketId === JAMKHED);
  assert.ok(jamkhed.length >= 2);
  const grades = jamkhed.map((row) => row.grade).sort();
  assert.ok(grades.includes("FAQ"));
  assert.ok(grades.includes("Non-FAQ"));
});

test("snapshot provenance remains the existing locked hash", async () => {
  const execution = await executeAgentTool("get_provenance", {});
  const parsed = parseOutput(execution);
  const snapshot = parsed.snapshot as Record<string, unknown>;
  assert.equal(snapshot.sha256, SNAPSHOT_HASH);
});