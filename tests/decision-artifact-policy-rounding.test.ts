import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  ARTIFACT_VERIFICATION_CHECK_IDS,
  type DecisionArtifact,
  createDecisionArtifact,
  encodeDecisionId,
  verifyDecisionArtifact,
} from "../lib/decision/artifact.ts";
import {
  COMPARISON_OBJECTIVE,
  COMPARISON_TIE_BREAKER_POLICY,
  compareRankingFacts,
  compareRouteDestinations,
  rankingFacts,
} from "../lib/economics/compare.ts";
import { ROUTE_ROUNDING, calculateRouteEconomics } from "../lib/economics/route.ts";
import {
  SCENARIO_BREAK_EVEN_FREIGHT_POLICY,
  SCENARIO_BREAK_EVEN_PRICE_POLICY,
  SCENARIO_ROUNDING,
  calculateScenario,
} from "../lib/economics/scenario.ts";
import { verifyStoredDecisionArtifact } from "../components/decision/verify-artifact-action.ts";

const NASIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const LASALGAON = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const ONION_RED = "cmd-onion-red-4d86651905";

async function comparison() {
  return await compareRouteDestinations({
    originMarketId: NASIK,
    commodityId: ONION_RED,
    quantityKg: 10_000,
    destinationMarketIds: [
      "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b",
      "mkt-maharashtra-nashik-apmc-sinner-baea073944",
    ],
    priceSelection: { field: "modal", grade: "Local" },
  });
}

async function artifact(createdAt = "2026-12-11T18:30:00.000Z"): Promise<DecisionArtifact> {
  return createDecisionArtifact({
    comparison: await comparison(),
    createdAt,
  });
}

function cloneArtifact(value: DecisionArtifact): DecisionArtifact {
  return structuredClone(value);
}

function stripComments(source: string): string {
  return source
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const REPORT_SOURCE = stripComments(
  readFileSync(
    new URL("../components/decision/decision-report.tsx", import.meta.url),
    "utf8",
  ),
);

// ---------------------------------------------------------------------------
// Objective and tie-break policy are artifact-bound
// ---------------------------------------------------------------------------

test("same decision and same policy produce the same decision id", async () => {
  const first = await artifact("2026-12-11T18:30:00.000Z");
  const second = await artifact("2026-12-12T18:30:00.000Z");

  assert.equal(first.decisionId, second.decisionId);
  assert.equal(first.objective, COMPARISON_OBJECTIVE);
  assert.deepEqual(first.tieBreakerPolicy, [
    ...COMPARISON_TIE_BREAKER_POLICY,
  ]);
  assert.deepEqual(
    first.tieBreakerPolicy,
    second.tieBreakerPolicy,
  );
});

test("changing objective changes the canonical decision id", async () => {
  const base = await artifact();
  const changedObjectiveId = encodeDecisionId({
    ...base,
    objective: "minimize_seller_net_realization",
  });

  assert.notEqual(changedObjectiveId, base.decisionId);
});

test("changing tie breaker policy changes the canonical decision id", async () => {
  const base = await artifact();
  const changedTieBreakerId = encodeDecisionId({
    ...base,
    tieBreakerPolicy: [...COMPARISON_TIE_BREAKER_POLICY].reverse(),
  });

  assert.notEqual(changedTieBreakerId, base.decisionId);
});

test("tampered objective is rejected", async () => {
  const base = await artifact();
  const tampered = cloneArtifact(base);
  tampered.objective = "minimize_seller_net_realization";

  const result = verifyDecisionArtifact(tampered);
  assert.equal(result.passed, false);
  assert.ok(result.failedCheckIds.includes("decision_policy"));
  assert.ok(result.failedCheckIds.includes("decision_id_recomputed"));
});

test("tampered tie breaker policy is rejected", async () => {
  const base = await artifact();
  const tampered = cloneArtifact(base);
  tampered.tieBreakerPolicy = [...COMPARISON_TIE_BREAKER_POLICY].reverse();

  const result = verifyDecisionArtifact(tampered);
  assert.equal(result.passed, false);
  assert.ok(result.failedCheckIds.includes("decision_policy"));
  assert.ok(result.failedCheckIds.includes("decision_id_recomputed"));
});

test("artifact verification records and passes the decision policy check", async () => {
  const base = await artifact();
  const result = verifyDecisionArtifact(base);

  assert.equal(result.passed, true);
  assert.equal(
    ARTIFACT_VERIFICATION_CHECK_IDS.includes("decision_policy"),
    true,
  );
  const policyCheck = result.checks.find((check) => check.id === "decision_policy");
  assert.ok(policyCheck);
  assert.equal(policyCheck.passed, true);
});

test("artifact declared policy drives ranking consistency", async () => {
  const base = await artifact();
  const result = verifyDecisionArtifact(base);
  assert.equal(result.passed, true);

  const expectedOrder = [...base.rankedCandidates]
    .map((candidate) => rankingFacts(candidate.route))
    .sort(compareRankingFacts)
    .map((fact) => fact.destinationMarketId);

  assert.deepEqual(
    base.rankedCandidates.map((candidate) => candidate.route.destination.id),
    expectedOrder,
  );
  assert.equal(
    base.objective,
    COMPARISON_OBJECTIVE,
  );
});

test("decision page renders policy fields only from the verified artifact", async () => {
  const base = await artifact();
  const outcome = await verifyStoredDecisionArtifact({
    requestedId: base.decisionId,
    artifact: base,
  });

  assert.equal(outcome.status, "verified");
  if (outcome.status !== "verified") {
    return;
  }
  assert.equal("objective" in outcome, false);
  assert.equal("tieBreakerPolicy" in outcome, false);
  assert.equal(outcome.artifact.objective, base.objective);
  assert.deepEqual(outcome.artifact.tieBreakerPolicy, base.tieBreakerPolicy);

  assert.match(REPORT_SOURCE, /artifact\.objective/);
  assert.match(REPORT_SOURCE, /artifact\.tieBreakerPolicy\.join/);
  assert.equal(REPORT_SOURCE.includes("outcome.objective"), false);
  assert.equal(REPORT_SOURCE.includes("outcome.tieBreakerPolicy"), false);
});

test("verification result cannot inject current server policy into the artifact", async () => {
  const base = await artifact();
  const outcome = await verifyStoredDecisionArtifact({
    requestedId: base.decisionId,
    artifact: base,
  });

  if (outcome.status !== "verified") {
    assert.fail("artifact should verify");
  }

  const serialized = JSON.stringify(outcome);
  assert.equal(serialized.includes("objective\":"), true);
  assert.equal(
    serialized.includes(`"objective":"${COMPARISON_OBJECTIVE}"`),
    true,
  );
  assert.equal(serialized.includes("tieBreakerPolicy"), true);
  // The returned policy must be inside the artifact, not beside it.
  assert.equal(
    outcome.artifact.objective === COMPARISON_OBJECTIVE,
    true,
  );
  assert.equal(
    outcome.artifact.tieBreakerPolicy.every(
      (step, index) => step === COMPARISON_TIE_BREAKER_POLICY[index],
    ),
    true,
  );
});

// ---------------------------------------------------------------------------
// Rounding provenance
// ---------------------------------------------------------------------------

test("route economics uses half_up integer paise rounding", async () => {
  const route = await calculateRouteEconomics({
    originMarketId: NASIK,
    destinationMarketId: LASALGAON,
    commodityId: ONION_RED,
    quantityKg: 10_000,
    priceSelection: { field: "modal", grade: "Local" },
  });

  assert.equal(route.rounding, ROUTE_ROUNDING);
  assert.equal(route.rounding, "half_up");
  assert.equal(route.netRealizationPaise, 19_896_497);
  assert.equal(route.netPerKg.roundedPaise, 1_990);
  assert.equal(route.netPerQuintal.roundedPaise, 198_965);
  assert.equal(route.netPerTonne.roundedPaise, 1_989_650);
});

test("scenario delta and break-even policies are separate from route rounding", async () => {
  const result = await calculateScenario({
    baseline: {
      originMarketId: NASIK,
      destinationMarketId: LASALGAON,
      commodityId: ONION_RED,
      quantityKg: 10_000,
    },
    overrides: {
      destinationPricePaisePerQtl: 220_000,
    },
  });

  assert.equal(result.scenario.rounding, ROUTE_ROUNDING);
  assert.equal(result.deltas.rounding, SCENARIO_ROUNDING);
  assert.equal(result.deltas.rounding, "half_away_from_zero");
  assert.equal(
    result.deltas.netRealizationPaise,
    result.scenario.netRealizationPaise - result.baseline.netRealizationPaise,
  );
  const destinationPrice = result.breakEven.destinationPrice;
  assert.equal(destinationPrice.status, "computed");
  if (destinationPrice.status === "computed") {
    assert.equal(
      destinationPrice.roundingPolicy,
      SCENARIO_BREAK_EVEN_PRICE_POLICY,
    );
  }
  const freightRate = result.breakEven.freightRate;
  assert.equal(freightRate.status, "computed");
  if (freightRate.status === "computed") {
    assert.equal(
      freightRate.roundingPolicy,
      SCENARIO_BREAK_EVEN_FREIGHT_POLICY,
    );
  }
});

test("artifact provenance names every rounding policy explicitly", async () => {
  const base = await artifact();
  const rounding = base.economicsSummary.calculation.rounding;

  assert.equal(rounding.routeMonetaryRounding, ROUTE_ROUNDING);
  assert.equal(rounding.scenarioRouteRecalculationRounding, ROUTE_ROUNDING);
  assert.equal(rounding.comparisonOrderingRounding, "none_integer_paise_exact_comparison");
  assert.equal(rounding.scenarioDeltaRounding, SCENARIO_ROUNDING);
  assert.equal(rounding.scenarioBreakEvenPricePolicy, SCENARIO_BREAK_EVEN_PRICE_POLICY);
  assert.equal(rounding.scenarioBreakEvenFreightPolicy, SCENARIO_BREAK_EVEN_FREIGHT_POLICY);

  assert.match(
    REPORT_SOURCE,
    /routeMonetaryRounding/,
  );
  assert.match(
    REPORT_SOURCE,
    /comparisonOrderingRounding/,
  );
  assert.match(
    REPORT_SOURCE,
    /scenarioDeltaRounding/,
  );
  assert.match(
    REPORT_SOURCE,
    /scenarioBreakEvenPricePolicy/,
  );
  assert.match(
    REPORT_SOURCE,
    /scenarioBreakEvenFreightPolicy/,
  );

  // No single generic rounding value is displayed.
  assert.equal(REPORT_SOURCE.includes("{calculation.rounding}"), false);
  assert.equal(
    REPORT_SOURCE.includes(
      "{artifact.economicsSummary.calculation.rounding}",
    ),
    false,
  );
});

test("documented route policy reproduces Golden Lasalgaon artifact economics", async () => {
  const route = await calculateRouteEconomics({
    originMarketId: NASIK,
    destinationMarketId: LASALGAON,
    commodityId: ONION_RED,
    quantityKg: 10_000,
    priceSelection: { field: "modal", grade: "Local" },
  });

  assert.equal(route.rounding, (await baseArtifact()).economicsSummary.calculation.rounding.routeMonetaryRounding);
  assert.equal(route.price.paisePerQtl, 210_000);
  assert.equal(route.grossSaleValuePaise, 21_000_000);
  assert.equal(route.totalSellerBorneCostPaise, 1_103_503);
  assert.equal(route.netRealizationPaise, 19_896_497);
});

async function baseArtifact(): Promise<DecisionArtifact> {
  return await artifact();
}