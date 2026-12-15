import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { POST as postScenario } from "../app/api/scenario/route.ts";
import { ScenarioResponseSchema } from "../app/api/scenario/route.ts";
import {
  type DecisionArtifact,
  createDecisionArtifact,
  verifyDecisionArtifact,
} from "../lib/decision/artifact.ts";
import { compareRouteDestinations } from "../lib/economics/compare.ts";
import {
  SCENARIO_ROUNDING,
  calculateScenario,
} from "../lib/economics/scenario.ts";
import { calculateRouteEconomics } from "../lib/economics/route.ts";
import { marketRepository } from "../lib/market/repository.ts";
import { parseRupeesToIntegerPaise } from "../lib/format-money.ts";
import { verifyScenarioResponse } from "../components/decision/verify-scenario-action.ts";

const NASIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const LASALGAON = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const SINNER = "mkt-maharashtra-nashik-apmc-sinner-baea073944";
const ONION_RED = "cmd-onion-red-4d86651905";

function stripComments(source: string): string {
  return source
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const COST_SOURCE = stripComments(
  readFileSync(
    new URL("../components/decision/cost-composition.tsx", import.meta.url),
    "utf8",
  ),
);
const COST_BREAKDOWN_SOURCE = stripComments(
  readFileSync(
    new URL("../components/decision/cost-breakdown.tsx", import.meta.url),
    "utf8",
  ),
);
const SCENARIO_SOURCE = stripComments(
  readFileSync(
    new URL("../components/decision/scenario-lab.tsx", import.meta.url),
    "utf8",
  ),
);
const ACTION_SOURCE = stripComments(
  readFileSync(
    new URL("../components/decision/verify-scenario-action.ts", import.meta.url),
    "utf8",
  ),
);
const REPORT_SOURCE = stripComments(
  readFileSync(
    new URL("../components/decision/decision-report.tsx", import.meta.url),
    "utf8",
  ),
);

async function comparison() {
  return await compareRouteDestinations({
    originMarketId: NASIK,
    commodityId: ONION_RED,
    quantityKg: 10_000,
    destinationMarketIds: [LASALGAON, SINNER],
    priceSelection: { field: "modal", grade: "Local" },
  });
}

async function artifact(): Promise<DecisionArtifact> {
  return createDecisionArtifact({
    comparison: await comparison(),
    createdAt: marketRepository.getSnapshotMetadata().capturedAt,
  });
}

function recommendedRoute(base: DecisionArtifact) {
  const recommended = base.rankedCandidates.find(
    (candidate) =>
      candidate.route.destination.id ===
      base.recommendation.destinationMarketId,
  );
  assert.ok(recommended);
  return recommended.route;
}

async function runScenarioApi(
  base: DecisionArtifact,
  overrides: Record<string, number>,
): Promise<{ status: number; body: unknown }> {
  const request = new Request("http://localhost/api/scenario", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ baseline: base, overrides }),
  });
  const response = await postScenario(request);
  const body = (await response.json()) as unknown;
  return { status: response.status, body };
}

async function verifiedScenario(
  base: DecisionArtifact,
  overrides: Record<string, number>,
) {
  const response = await runScenarioApi(base, overrides);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const outcome = await verifyScenarioResponse({
    response: response.body,
    baselineArtifact: base,
  });
  assert.equal(outcome.status, "verified", JSON.stringify(outcome));
  if (outcome.status !== "verified") {
    assert.fail("scenario response should verify");
  }
  return outcome.result;
}

// ---------------------------------------------------------------------------
// Cost composition
// ---------------------------------------------------------------------------

test("cost composition gross is displayed from the artifact", async () => {
  const route = recommendedRoute(await artifact());
  assert.match(
    COST_SOURCE,
    /formatPaiseAsRupees\(route\.grossSaleValuePaise\)/,
  );
  assert.equal(
    Number.isInteger(route.grossSaleValuePaise),
    true,
    "artifact gross must be integer paise",
  );
});

test("cost composition seller cost lines are displayed from the artifact", async () => {
  const route = recommendedRoute(await artifact());
  const sellerLines = route.costLines.filter(
    (line) => line.deductedFromSellerNet,
  );

  assert.ok(sellerLines.length > 0);
  assert.match(
    COST_SOURCE,
    /line\.deductedFromSellerNet/,
  );
  assert.match(
    COST_SOURCE,
    /line\.amountPaise/,
  );
});

test("cost composition buyer cost lines are displayed from the artifact", async () => {
  const route = recommendedRoute(await artifact());
  const buyerLines = route.costLines.filter(
    (line) => !line.deductedFromSellerNet,
  );

  assert.ok(buyerLines.length > 0);
  assert.match(
    COST_SOURCE,
    /!line\.deductedFromSellerNet/,
  );
});

test("cost composition net realization is displayed from the artifact", async () => {
  const route = recommendedRoute(await artifact());
  assert.match(
    COST_SOURCE,
    /formatPaiseAsRupees\(route\.netRealizationPaise\)/,
  );
  assert.equal(
    Number.isInteger(route.netRealizationPaise),
    true,
  );
});

test("cost composition conservation relationship is displayed, not calculated", () => {
  assert.match(
    COST_SOURCE,
    /formatPaiseAsRupees\(route\.grossSaleValuePaise\)/,
  );
  assert.match(
    COST_SOURCE,
    /formatPaiseAsRupees\(route\.totalSellerBorneCostPaise\)/,
  );
  assert.match(
    COST_SOURCE,
    /formatPaiseAsRupees\(route\.netRealizationPaise\)/,
  );
  assert.match(
    COST_SOURCE,
    /Conservation invariant verified by the Decision Artifact verifier/,
  );
  assert.equal(
    COST_SOURCE.includes(
      "route.netRealizationPaise - route.totalSellerBorneCostPaise",
    ),
    false,
  );
});

test("buyer borne lines are visibly excluded from seller net", () => {
  assert.match(
    COST_SOURCE,
    /Excluded from seller net/,
  );
  assert.match(
    COST_SOURCE,
    /excluded from seller net/,
  );
  assert.match(
    COST_SOURCE,
    /never reduce seller net realization/,
  );
});

test("assumption scope is rendered from the artifact", async () => {
  const route = recommendedRoute(await artifact());
  assert.ok(route.assumptions.used.length > 0);
  assert.match(
    COST_SOURCE,
    /route\.assumptions\.used/,
  );
  assert.match(
    COST_SOURCE,
    /assumption\?\.appliesTo/,
  );
});

test("supervision is shown as a 5 bps model rate", () => {
  assert.match(
    COST_SOURCE,
    /bps model rate/,
  );
  assert.equal(
    COST_SOURCE.includes("5 bps statutory ceiling"),
    false,
  );
});

test("supervision statutory ceiling is shown separately", () => {
  assert.match(
    COST_SOURCE,
    /bps statutory ceiling/,
  );
  assert.match(
    COST_SOURCE,
    /assumption\.range\.max/,
  );
});

test("cost composition has no paise/rupee inversion", () => {
  for (const raw of [
    "{route.grossSaleValuePaise}",
    "{route.totalSellerBorneCostPaise}",
    "{route.netRealizationPaise}",
  ]) {
    assert.equal(COST_SOURCE.includes(raw), false, `${raw} rendered raw`);
  }
});

test("cost composition does not calculate economics locally", () => {
  for (const pattern of [
    "calculateRouteEconomics",
    "calculateScenario",
    "route.netRealizationPaise -",
    "route.netRealizationPaise +",
  ]) {
    assert.equal(COST_SOURCE.includes(pattern), false, pattern);
  }
});

test("cost bar has an accessible text equivalent", () => {
  assert.match(COST_SOURCE, /role="region"/);
  assert.match(
    COST_SOURCE,
    /Width is a visual proportion within its cost group, not an economic result\./,
  );
  assert.match(COST_BREAKDOWN_SOURCE, /<table/);
  assert.match(COST_BREAKDOWN_SOURCE, /<caption/);
  assert.match(COST_BREAKDOWN_SOURCE, /scope="col"/);
});

// ---------------------------------------------------------------------------
// Scenario lab contract and baseline
// ---------------------------------------------------------------------------

test("scenario baseline values come from the verified artifact", async () => {
  const base = await artifact();
  const route = recommendedRoute(base);

  assert.match(
    SCENARIO_SOURCE,
    /artifact\.recommendation\.destinationMarketName/,
  );
  assert.match(
    SCENARIO_SOURCE,
    /artifact\.recommendation\.pricePaisePerQtl/,
  );
  assert.match(
    SCENARIO_SOURCE,
    /artifact\.request\.storageDays/,
  );
  assert.match(
    SCENARIO_SOURCE,
    /artifact\.recommendation\.netRealizationPaise/,
  );
  assert.match(
    SCENARIO_SOURCE,
    /artifact\.recommendation\.netPerKgPaise/,
  );
  assert.equal(Number.isInteger(route.price.paisePerQtl), true);
});

test("destination price override submission is accepted by the existing API", async () => {
  const base = await artifact();
  const result = await verifiedScenario(base, {
    destinationPricePaisePerQtl: 220_000,
  });

  assert.equal(result.inputs.overrides.destinationPrice?.value, 220_000);
  assert.equal(result.scenario.price.paisePerQtl, 220_000);
  assert.match(SCENARIO_SOURCE, /destinationPricePaisePerQtl/);
});

test("freight override submission is accepted by the existing API", async () => {
  const base = await artifact();
  const result = await verifiedScenario(base, {
    freightPaisePerTonneKm: 400,
  });

  assert.equal(result.inputs.overrides.freight?.value, 400);
  assert.equal(result.assumptions.freight.overridden, true);
  assert.match(SCENARIO_SOURCE, /freightPaisePerTonneKm/);
});

test("hold/storage days override submission is accepted by the existing API", async () => {
  const base = await artifact();
  const result = await verifiedScenario(base, {
    storageDays: 30,
  });

  assert.equal(result.inputs.overrides.storageDays?.value, 30);
  assert.equal(result.assumptions.storage?.storageDays, 30);
  assert.match(SCENARIO_SOURCE, /overrides\.storageDays/);
});

test("combined overrides submission is accepted by the existing API", async () => {
  const base = await artifact();
  const result = await verifiedScenario(base, {
    destinationPricePaisePerQtl: 220_000,
    freightPaisePerTonneKm: 400,
    storageDays: 30,
  });

  assert.equal(result.inputs.overrides.destinationPrice?.value, 220_000);
  assert.equal(result.inputs.overrides.freight?.value, 400);
  assert.equal(result.inputs.overrides.storageDays?.value, 30);
});

test("scenario controls use explicit units", () => {
  assert.match(SCENARIO_SOURCE, /₹\/quintal/);
  assert.match(SCENARIO_SOURCE, /₹\/tonne-km/);
  assert.match(SCENARIO_SOURCE, /\(days\)/);
});

test("scenario rupee input is converted to integer paise", () => {
  assert.equal(parseRupeesToIntegerPaise("2200.00"), 220_000);
  assert.equal(parseRupeesToIntegerPaise("4.00"), 400);
  assert.equal(parseRupeesToIntegerPaise("4.0"), 400);
  assert.equal(parseRupeesToIntegerPaise("2200"), 220_000);
  assert.equal(parseRupeesToIntegerPaise("2200.000"), null);
  assert.equal(parseRupeesToIntegerPaise("-1"), null);
  assert.equal(parseRupeesToIntegerPaise("abc"), null);
});

test("scenario response is verified through the existing response schema", async () => {
  const base = await artifact();
  const response = await runScenarioApi(base, {
    destinationPricePaisePerQtl: 220_000,
  });
  const parsed = ScenarioResponseSchema.parse(response.body);

  const outcome = await verifyScenarioResponse({
    response: response.body,
    baselineArtifact: base,
  });
  assert.equal(outcome.status, "verified");
  assert.equal(parsed.verification.passed, true);
});

test("malformed scenario response is rejected", async () => {
  const base = await artifact();
  const outcome = await verifyScenarioResponse({
    response: { malformed: true },
    baselineArtifact: base,
  });

  assert.equal(outcome.status, "rejected");
  assert.equal(
    outcome.status === "rejected" &&
      outcome.failedCheckIds.includes("scenario_schema"),
    true,
  );
});

test("baseline artifact stays unchanged after scenario submission", async () => {
  const base = await artifact();
  const beforeJson = JSON.stringify(base);

  const response = await runScenarioApi(base, {
    destinationPricePaisePerQtl: 220_000,
    freightPaisePerTonneKm: 400,
    storageDays: 30,
  });
  assert.equal(response.status, 200);

  const afterJson = JSON.stringify(base);
  assert.equal(afterJson, beforeJson);
  assert.equal(base.decisionId, createDecisionArtifact({
    comparison: await comparison(),
    createdAt: base.metadata.createdAt,
  }).decisionId);
});

test("baseline decision ID stays unchanged after scenario submission", async () => {
  const base = await artifact();
  const beforeId = base.decisionId;
  await runScenarioApi(base, { storageDays: 30 });
  assert.equal(base.decisionId, beforeId);
});

test("baseline artifact verifier remains valid after scenario submission", async () => {
  const base = await artifact();
  await runScenarioApi(base, { storageDays: 30 });
  assert.equal(verifyDecisionArtifact(base).passed, true);
});

test("positive and negative delta rendering is text-labelled, not color-only", () => {
  assert.match(SCENARIO_SOURCE, /text-success/);
  assert.match(SCENARIO_SOURCE, /text-danger/);
  assert.match(SCENARIO_SOURCE, /increase/);
  assert.match(SCENARIO_SOURCE, /decrease/);
  assert.match(SCENARIO_SOURCE, /no change/);
});

test("scenario result renders positive and negative delta values", async () => {
  const base = await artifact();
  const increase = await verifiedScenario(base, {
    freightPaisePerTonneKm: 0,
  });
  assert.equal(increase.deltas.netRealizationPaise > 0, true);

  const decrease = await verifiedScenario(base, {
    destinationPricePaisePerQtl: 220_000,
  });
  assert.equal(decrease.deltas.netRealizationPaise < 0, true);
});

test("break-even destination price is rendered from the engine result", async () => {
  const base = await artifact();
  const result = await verifiedScenario(base, {
    destinationPricePaisePerQtl: 220_000,
  });
  assert.equal(result.breakEven.destinationPrice.status, "computed");
  assert.match(
    SCENARIO_SOURCE,
    /formatPaiseAsRupees\(\s*result\.breakEven\.destinationPrice\.paisePerQuintal\s*,?\s*\)/,
  );
});

test("break-even freight is rendered from the engine result", async () => {
  const base = await artifact();
  const result = await verifiedScenario(base, {});
  assert.equal(result.breakEven.freightRate.status, "computed");
  assert.match(
    SCENARIO_SOURCE,
    /formatPaiseAsRupees\(\s*result\.breakEven\.freightRate\.paisePerTonneKm\s*,?\s*\)/,
  );
});

test("unavailable break-even is rendered without inventing zero", async () => {
  const baselineRequest = {
    originMarketId: NASIK,
    destinationMarketId: LASALGAON,
    commodityId: ONION_RED,
    quantityKg: 10_000,
    priceSelection: { field: "modal" as const, grade: "Local" },
  };
  const result = await calculateScenario({
    baseline: baselineRequest,
    overrides: {},
    targetNetRealizationPaise: Number.MAX_SAFE_INTEGER,
  });

  assert.equal(result.breakEven.destinationPrice.status, "unavailable");
  assert.equal(result.breakEven.freightRate.status, "unavailable");
  assert.match(SCENARIO_SOURCE, /Unavailable/);
  assert.match(SCENARIO_SOURCE, /unavailableReason/);
});

test("zero storage sentinel warning is rendered from the engine warning", async () => {
  const base = await artifact();
  const result = await verifiedScenario(base, { storageDays: 30 });
  const warning = result.warnings.structured.find(
    (item) => item.code === "zero_storage_sentinel",
  );

  assert.ok(warning);
  assert.match(
    SCENARIO_SOURCE,
    /Storage cost not quantified in the current model\. Scenario\s+excludes a storage charge\./,
  );
  assert.match(SCENARIO_SOURCE, /Engine warning:/);
});

test("unsupported storage combination is handled explicitly", async () => {
  await assert.rejects(
    async () =>
      await calculateRouteEconomics({
        originMarketId: NASIK,
        destinationMarketId: LASALGAON,
        commodityId: ONION_RED,
        quantityKg: 10_000,
        priceSelection: { field: "modal", grade: "Local" },
        storageDays: 30,
        applyStorageShrinkage: true,
      }),
    (error: unknown) =>
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: unknown }).code === "SHRINKAGE_UNSUPPORTED",
  );

  assert.match(SCENARIO_SOURCE, /UNSUPPORTED_SHRINKAGE/);
  assert.match(
    SCENARIO_SOURCE,
    /The current model does not support this storage or shrinkage combination\./,
  );
});

test("missing storage days with shrinkage is handled explicitly", async () => {
  await assert.rejects(
    async () =>
      await calculateRouteEconomics({
        originMarketId: NASIK,
        destinationMarketId: LASALGAON,
        commodityId: ONION_RED,
        quantityKg: 10_000,
        priceSelection: { field: "modal", grade: "Local" },
        applyStorageShrinkage: true,
      }),
    (error: unknown) =>
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: unknown }).code ===
        "SHRINKAGE_REQUIRES_STORAGE_DAYS",
  );

  assert.match(SCENARIO_SOURCE, /UNSUPPORTED_SHRINKAGE/);
});

test("stale snapshot failure is handled explicitly", () => {
  assert.match(SCENARIO_SOURCE, /SNAPSHOT_INVALID/);
  assert.match(
    SCENARIO_SOURCE,
    /The validated snapshot is inconsistent; no scenario result is rendered\./,
  );
});

test("scenario API failure state is explicit", async () => {
  const base = await artifact();
  const response = await runScenarioApi(base, {
    destinationPricePaisePerQtl: 220_000,
  });
  assert.equal(response.status, 200);

  const tampered = structuredClone(base);
  tampered.objective = "minimize_seller_net_realization";
  const failed = await runScenarioApi(tampered, {
    destinationPricePaisePerQtl: 220_000,
  });
  assert.equal(failed.status >= 400, true);
  assert.match(SCENARIO_SOURCE, /Scenario request failed/);
  assert.match(SCENARIO_SOURCE, /Failed checks:/);
});

test("invalid or tampered baseline artifact is handled explicitly", async () => {
  const base = await artifact();
  const tampered = structuredClone(base);
  tampered.recommendation.destinationMarketName = "Tampered destination";
  const response = await runScenarioApi(tampered, {
    destinationPricePaisePerQtl: 220_000,
  });

  assert.equal(response.status, 422);
  const outcome = await verifyScenarioResponse({
    response: { error: { code: "BASELINE_VERIFICATION_FAILED" } },
    baselineArtifact: tampered,
  });
  assert.equal(outcome.status, "rejected");
  assert.match(REPORT_SOURCE, /Decision artifact verification failed/);
});

// ---------------------------------------------------------------------------
// Provenance, determinism, security
// ---------------------------------------------------------------------------

test("scenario provenance preserves snapshot source and price evidence", async () => {
  const base = await artifact();
  const result = await verifiedScenario(base, {
    destinationPricePaisePerQtl: 220_000,
  });

  assert.equal(
    result.provenance.snapshot.sha256,
    base.provenance.snapshot.sha256,
  );
  assert.equal(
    result.provenance.snapshot.sourceId,
    base.provenance.snapshot.sourceId,
  );
  assert.equal(
    result.assumptions.price.observationId,
    recommendedRoute(base).price.observationId,
  );
  assert.equal(
    result.scenario.price.sourceId,
    recommendedRoute(base).price.sourceId,
  );
  assert.match(
    SCENARIO_SOURCE,
    /result\.assumptions\.price\.observationId/,
  );
  assert.match(SCENARIO_SOURCE, /result\.assumptions\.used/);
});

test("scenario provenance preserves rounding policies", async () => {
  const base = await artifact();
  const result = await verifiedScenario(base, { storageDays: 30 });

  assert.equal(result.deltas.rounding, SCENARIO_ROUNDING);
  assert.equal(
    result.scenario.rounding,
    base.economicsSummary.calculation.rounding.routeMonetaryRounding,
  );
  assert.match(SCENARIO_SOURCE, /result\.deltas\.rounding/);
  assert.match(SCENARIO_SOURCE, /result\.scenario\.rounding/);
});

test("scenario lab uses only the intended scenario API", () => {
  assert.equal(
    (SCENARIO_SOURCE.match(/fetch\(/g) ?? []).length,
    1,
  );
  assert.equal(SCENARIO_SOURCE.includes('fetch("/api/scenario"'), true);
  assert.equal(SCENARIO_SOURCE.includes("/api/markets"), false);
  assert.equal(SCENARIO_SOURCE.includes("/api/compare"), false);
});

test("scenario lab has no filesystem access", () => {
  for (const [name, source] of [
    ["scenario", SCENARIO_SOURCE],
    ["cost", COST_SOURCE],
    ["action", ACTION_SOURCE],
  ] as const) {
    assert.equal(/readFileSync|node:fs/.test(source), false, `${name} fs`);
  }
});

test("scenario lab duplicates no route or scenario formulas", () => {
  for (const [name, source] of [
    ["scenario", SCENARIO_SOURCE],
    ["cost", COST_SOURCE],
  ] as const) {
    assert.equal(
      /calculateRouteEconomics|calculateScenario|compareRouteDestinations/.test(
        source,
      ),
      false,
      `${name} formula`,
    );
    assert.equal(
      /netRealizationPaise\s*-|netRealizationPaise\s*\+/.test(source),
      false,
      `${name} net arithmetic`,
    );
  }
});

test("repeated scenario responses are deterministic", async () => {
  const base = await artifact();
  const first = await verifiedScenario(base, {
    destinationPricePaisePerQtl: 220_000,
    freightPaisePerTonneKm: 400,
    storageDays: 30,
  });
  const second = await verifiedScenario(base, {
    destinationPricePaisePerQtl: 220_000,
    freightPaisePerTonneKm: 400,
    storageDays: 30,
  });

  assert.equal(JSON.stringify(first), JSON.stringify(second));
});

test("scenario inputs are accessible", () => {
  assert.match(SCENARIO_SOURCE, /id="scenario-price-override"/);
  assert.match(SCENARIO_SOURCE, /id="scenario-freight-override"/);
  assert.match(SCENARIO_SOURCE, /id="scenario-hold-days"/);
  assert.match(SCENARIO_SOURCE, /label="Destination price override/);
  assert.match(SCENARIO_SOURCE, /role="status"/);
  assert.match(SCENARIO_SOURCE, /role="alert"/);
});

test("scenario lab mobile structure keeps tables internal", () => {
  assert.match(SCENARIO_SOURCE, /grid gap-6 p-5 min-\[1000px\]:grid-cols-12/);
  assert.match(SCENARIO_SOURCE, /overflow-x-auto/);
  assert.match(SCENARIO_SOURCE, /min-w-\[720px\]/);
  assert.match(SCENARIO_SOURCE, /min-\[390px\]:grid-cols-1/);
});

test("placeholder scenario is no longer rendered by the decision report", () => {
  assert.equal(REPORT_SOURCE.includes("ScenarioLabPlaceholder"), false);
  assert.match(REPORT_SOURCE, /<ScenarioLab/);
});

// ---------------------------------------------------------------------------
// Golden integration path
// ---------------------------------------------------------------------------

test("golden path: verified artifact to verified scenario response and stable baseline", async () => {
  const base = await artifact();
  const beforeJson = JSON.stringify(base);

  const response = await runScenarioApi(base, { storageDays: 30 });
  assert.equal(response.status, 200, JSON.stringify(response.body));

  const outcome = await verifyScenarioResponse({
    response: response.body,
    baselineArtifact: base,
  });
  assert.equal(outcome.status, "verified");
  if (outcome.status !== "verified") {
    return;
  }

  const result = outcome.result;
  assert.equal(result.baseline.decisionId, base.decisionId);
  assert.equal(result.verification.passed, true);
  assert.equal(result.baselineVerification.passed, true);
  assert.equal(
    result.deltas.netRealizationPaise,
    result.scenario.netRealizationPaise -
      result.baseline.route.netRealizationPaise,
  );
  assert.equal(
    JSON.stringify(base),
    beforeJson,
    "baseline artifact must remain byte-identical",
  );
  assert.equal(verifyDecisionArtifact(base).passed, true);
});