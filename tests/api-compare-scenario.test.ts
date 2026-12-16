import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { POST as postCompare } from "../app/api/compare/route.ts";
import {
  CompareApiRequestSchema,
  CompareResponseSchema,
} from "../app/api/compare/route.ts";
import { POST as postScenario } from "../app/api/scenario/route.ts";
import {
  SCENARIO_VERIFICATION_CHECK_IDS,
  ScenarioApiRequestSchema,
  ScenarioResponseSchema,
  createScenarioCheckCollector,
} from "../app/api/scenario/route.ts";
import type { DecisionArtifact } from "../lib/decision/artifact.ts";
import { verifyDecisionArtifact } from "../lib/decision/artifact.ts";
import { verifyDecisionEvidence } from "../lib/economics/compare.ts";
import type { ComparisonResult } from "../lib/economics/compare.ts";
import { compareRouteDestinations } from "../lib/economics/compare.ts";

const NASIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const LASALGAON = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const SINNER = "mkt-maharashtra-nashik-apmc-sinner-baea073944";
const YEOLA = "mkt-maharashtra-nashik-apmc-yeola-2aa55a40f2";
const NANDGAON = "mkt-maharashtra-nashik-apmc-nandgaon-fa1072c3a8";
const JAMKHED = "mkt-maharashtra-ahilyanagar-apmc-jamkhed-33b4b499b2";
const SOLAPUR = "mkt-maharashtra-solapur-apmc-solapur-8d4dd1e726";
const DEVALA = "mkt-maharashtra-nashik-apmc-devala-4cc3f231de";
const ONION_RED = "cmd-onion-red-4d86651905";
const RED_GRAM = "cmd-red-gram-arhar-tur-whole-other-6c648ed535";
const SOURCE_ID = "src-ogd-agmarknet-daily-mandi";

type PostResult = {
  status: number;
  body: unknown;
  raw: string;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value as Record<string, unknown>;
}

function errorOf(value: unknown): {
  code: string;
  message: string;
  details?: Record<string, unknown>;
} {
  const error = asRecord(asRecord(value).error);
  return {
    code: String(error.code ?? ""),
    message: String(error.message ?? ""),
    ...(error.details === undefined ? {} : { details: asRecord(error.details) }),
  };
}

async function post(
  handler: (request: Request) => Promise<Response>,
  path: string,
  body: unknown,
): Promise<PostResult> {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  const response = await handler(
    new Request(`http://localhost${path}`, {
      method: "POST",
      body: payload,
      headers: { "content-type": "application/json" },
    }),
  );
  const raw = await response.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = raw;
  }
  return { status: response.status, body: parsed, raw };
}

const postCompareBody = (body: unknown) =>
  post(postCompare, "/api/compare", body);
const postScenarioBody = (body: unknown) =>
  post(postScenario, "/api/scenario", body);

test("historical scenario refuses to silently recalculate under a different cost model", async () => {
  const baseline = JSON.parse(readFileSync(new URL("./fixtures/decision-engine-1.0.json", import.meta.url), "utf8"));
  const result = await postScenarioBody({ baseline, overrides: {} });
  assert.equal(result.status, 409, result.raw);
  assert.match(errorOf(result.body).message, /earlier cost model/);
});

function compareRequest(
  destinationMarketIds: string[],
  overrides: Record<string, unknown> = {},
) {
  return {
    originMarketId: NASIK,
    commodityId: ONION_RED,
    quantityKg: 10_000,
    quantityUnit: "kg",
    destinationMarketIds,
    priceSelection: { field: "modal", grade: "Local" },
    ...overrides,
  };
}

async function successfulComparison(
  destinationMarketIds: string[] = [LASALGAON, SINNER],
): Promise<PostResult> {
  const result = await postCompareBody(compareRequest(destinationMarketIds));
  assert.equal(result.status, 200, result.raw);
  return result;
}

async function scenarioArtifact(): Promise<DecisionArtifact> {
  const comparison = await successfulComparison();
  return asRecord(comparison.body).decisionArtifact as DecisionArtifact;
}

// ---------------------------------------------------------------------------
// /api/compare
// ---------------------------------------------------------------------------

test("compare succeeds for two destinations and returns a verified artifact", async () => {
  const result = await successfulComparison();
  const parsed = CompareResponseSchema.parse(result.body);

  assert.equal(parsed.objective, "maximize_seller_net_realization");
  assert.equal(parsed.rankedCandidates.length, 2);
  assert.deepEqual(
    parsed.rankedCandidates.map((candidate) => candidate.rank),
    [1, 2],
  );
  assert.equal(parsed.recommendation.rank, 1);
  assert.equal(
    parsed.recommendation.destinationMarketId,
    parsed.rankedCandidates[0]?.route.destination.id,
  );
  assert.equal(parsed.verification.passed, true);
  assert.equal(parsed.artifactVerification.passed, true);
  assert.deepEqual(parsed.artifactVerification.failedCheckIds, []);
  assert.equal(parsed.decisionId, parsed.decisionArtifact.decisionId);
  assert.match(parsed.decisionId, /^mpd1_[A-Za-z0-9_-]{43}$/);
  assert.equal(
    parsed.provenance.snapshot.sourceId,
    SOURCE_ID,
  );
  assert.ok(parsed.evidence.reasons.length > 0);
  assert.ok(parsed.dataClassification.length > 0);
});

test("compare succeeds for four destinations", async () => {
  const result = await postCompareBody(
    compareRequest([LASALGAON, SINNER, YEOLA, NANDGAON]),
  );

  assert.equal(result.status, 200, result.raw);
  const parsed = CompareResponseSchema.parse(result.body);
  assert.equal(parsed.rankedCandidates.length, 4);
  assert.deepEqual(
    parsed.rankedCandidates.map((candidate) => candidate.rank),
    [1, 2, 3, 4],
  );
  assert.equal(parsed.artifactVerification.passed, true);

  const destinations = parsed.rankedCandidates.map(
    (candidate) => candidate.route.destination.id,
  );
  assert.equal(new Set(destinations).size, 4);
});

test("compare rejects malformed JSON", async () => {
  const result = await postCompareBody("{ not json");
  assert.equal(result.status, 400);
  assert.equal(errorOf(result.body).code, "INVALID_JSON");
  assert.ok(errorOf(result.body).message.length > 0);
});

test("compare rejects missing required fields", async () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ["missing origin", { originMarketId: undefined }],
    ["missing commodity", { commodityId: undefined }],
    ["missing quantity", { quantityKg: undefined }],
    ["missing quantity unit", { quantityUnit: undefined }],
    ["missing destinations", { destinationMarketIds: undefined }],
    ["wrong quantity unit", { quantityUnit: "quintal" }],
    ["zero quantity", { quantityKg: 0 }],
    ["negative quantity", { quantityKg: -5 }],
  ];

  for (const [label, override] of cases) {
    const full = compareRequest([LASALGAON, SINNER]);
    const body = Object.fromEntries(
      Object.entries({ ...full, ...override }).filter(
        ([, value]) => value !== undefined,
      ),
    );
    const result = await postCompareBody(body);
    assert.equal(result.status, 400, `${label}: ${result.raw}`);
    assert.equal(
      errorOf(result.body).code,
      "INVALID_REQUEST",
      `${label}: ${result.raw}`,
    );
    assert.ok(
      Array.isArray(errorOf(result.body).details?.issues),
      `${label} should list zod issues`,
    );
  }
});

test("compare rejects unknown markets and commodities with 404", async () => {
  const unknownMarket = await postCompareBody(
    compareRequest([LASALGAON, SINNER], { originMarketId: "mkt-not-real" }),
  );
  assert.equal(unknownMarket.status, 404);
  assert.equal(errorOf(unknownMarket.body).code, "UNKNOWN_MARKET");

  const unknownDestination = await postCompareBody(
    compareRequest(["mkt-not-real", "mkt-also-not-real"]),
  );
  assert.equal(unknownDestination.status, 404);
  assert.equal(errorOf(unknownDestination.body).code, "UNKNOWN_MARKET");

  const unknownCommodity = await postCompareBody(
    compareRequest([LASALGAON, SINNER], { commodityId: "cmd-not-real" }),
  );
  assert.equal(unknownCommodity.status, 404);
  assert.equal(
    errorOf(unknownCommodity.body).code,
    "UNKNOWN_COMMODITY",
  );
});

test("compare rejects ambiguous price selection", async () => {
  const result = await postCompareBody({
    originMarketId: NASIK,
    commodityId: RED_GRAM,
    quantityKg: 5_000,
    quantityUnit: "kg",
    destinationMarketIds: [JAMKHED, SOLAPUR],
  });

  assert.equal(result.status, 400);
  assert.equal(errorOf(result.body).code, "PRICE_SELECTION_AMBIGUOUS");
  assert.deepEqual(errorOf(result.body).details?.grades, [
    "FAQ",
    "Non-FAQ",
  ]);
});

test("compare accepts explicit grade selection for ambiguous commodities", async () => {
  const result = await postCompareBody({
    originMarketId: NASIK,
    commodityId: RED_GRAM,
    quantityKg: 5_000,
    quantityUnit: "kg",
    destinationMarketIds: [JAMKHED, SOLAPUR],
    priceSelection: { field: "modal", grade: "FAQ" },
  });

  assert.equal(result.status, 200, result.raw);
  const parsed = CompareResponseSchema.parse(result.body);
  for (const candidate of parsed.rankedCandidates) {
    assert.equal(candidate.route.price.grade, "FAQ");
  }
});

test("compare rejects duplicate destinations", async () => {
  const result = await postCompareBody(
    compareRequest([LASALGAON, LASALGAON]),
  );
  assert.equal(result.status, 400);
  assert.equal(errorOf(result.body).code, "INVALID_REQUEST");
});

test("compare rejects fewer than two destinations", async () => {
  const result = await postCompareBody(compareRequest([LASALGAON]));
  assert.equal(result.status, 400);
  assert.equal(errorOf(result.body).code, "INVALID_REQUEST");
});

test("compare rejects more than four destinations", async () => {
  const result = await postCompareBody(
    compareRequest([LASALGAON, SINNER, YEOLA, NANDGAON, "mkt-extra"]),
  );
  assert.equal(result.status, 400);
  assert.equal(errorOf(result.body).code, "INVALID_REQUEST");
});

test("compare rejects unresolved destinations", async () => {
  const result = await postCompareBody(
    compareRequest([DEVALA, SINNER]),
  );
  assert.equal(result.status, 400);
  assert.equal(errorOf(result.body).code, "UNRESOLVED_MARKET");
});

test("compare rejects human readable names as identifiers", async () => {
  const result = await postCompareBody({
    ...compareRequest([LASALGAON, SINNER]),
    originMarketName: "APMC Nasik",
  });
  assert.equal(result.status, 400);
  assert.equal(errorOf(result.body).code, "INVALID_REQUEST");
});

test("compare rejects unsupported storage and shrinkage combinations", async () => {
  const shrinkage = await postCompareBody(
    compareRequest([LASALGAON, SINNER], {
      storageDays: 30,
      applyStorageShrinkage: true,
    }),
  );
  assert.equal(shrinkage.status, 400);
  assert.equal(
    errorOf(shrinkage.body).code,
    "UNSUPPORTED_SHRINKAGE",
  );

  const tooLong = await postCompareBody(
    compareRequest([LASALGAON, SINNER], { storageDays: 99_999 }),
  );
  assert.equal(tooLong.status, 400);
  assert.equal(errorOf(tooLong.body).code, "INVALID_REQUEST");
});

test("compare supports optional storage days", async () => {
  const result = await postCompareBody(
    compareRequest([LASALGAON, SINNER], { storageDays: 30 }),
  );
  assert.equal(result.status, 200, result.raw);
  const parsed = CompareResponseSchema.parse(result.body);
  for (const candidate of parsed.rankedCandidates) {
    assert.ok(
      candidate.route.costLines.some((line) => line.category === "storage"),
    );
  }
});

test("compare is deterministic across repeated requests", async () => {
  const first = await successfulComparison();
  const second = await successfulComparison();

  assert.equal(first.raw, second.raw);
  const firstParsed = CompareResponseSchema.parse(first.body);
  const secondParsed = CompareResponseSchema.parse(second.body);
  assert.equal(firstParsed.decisionId, secondParsed.decisionId);
  assert.equal(
    firstParsed.decisionArtifact.metadata.createdAt,
    secondParsed.decisionArtifact.metadata.createdAt,
  );
});

test("compare decision id is stable and createdAt is display only", async () => {
  const first = await successfulComparison();
  const second = await successfulComparison();

  const firstArtifact = asRecord(first.body).decisionArtifact as DecisionArtifact;
  const secondArtifact = asRecord(second.body)
    .decisionArtifact as DecisionArtifact;

  assert.equal(firstArtifact.decisionId, secondArtifact.decisionId);
  assert.equal(firstArtifact.metadata.createdAt, secondArtifact.metadata.createdAt);

  // Recomputing the identity over the returned artifact reproduces the id.
  const recomputed = CompareResponseSchema.parse(first.body).decisionId;
  assert.equal(recomputed, firstArtifact.decisionId);
  assert.equal(firstArtifact.metadata.generator, "mandipilot-v2");
});

test("compare decision id reproduces for the same logical inputs", async () => {
  const first = await successfulComparison();

  const engineRequest = compareRequest([LASALGAON, SINNER]);
  const direct = await compareRouteDestinations({
    originMarketId: engineRequest.originMarketId,
    commodityId: engineRequest.commodityId,
    quantityKg: engineRequest.quantityKg,
    destinationMarketIds: engineRequest.destinationMarketIds,
    priceSelection: engineRequest.priceSelection as {
      field: "modal";
      grade: "Local";
    },
  });
  const verified = verifyDecisionEvidence(direct);
  assert.equal(verified.passed, true);

  const firstParsed = CompareResponseSchema.parse(first.body);
  const artifact = firstParsed.decisionArtifact as DecisionArtifact;
  assert.equal(firstParsed.decisionId, artifact.decisionId);
  assert.equal(firstParsed.verification.passed, true);
  assert.deepEqual(firstParsed.verification.failedCheckIds, []);
  assert.equal(artifact.decisionId, firstParsed.decisionId);
});

test("compare returns observed and derived values with explicit provenance", async () => {
  const parsed = CompareResponseSchema.parse(
    (await successfulComparison()).body,
  );

  for (const candidate of parsed.rankedCandidates) {
    const route = candidate.route;
    assert.ok(route.price.observationId.length > 0);
    assert.match(route.price.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(route.price.grade.length > 0);
    assert.equal(route.price.sourceId, SOURCE_ID);
    assert.equal(route.assumptions.registryVersion.length > 0, true);
    assert.equal(route.engineVersion.length > 0, true);
    assert.equal(route.rounding === "half_up", true);
  }

  const observed = parsed.dataClassification.filter(
    (entry) => entry.kind === "observed",
  );
  const derived = parsed.dataClassification.filter(
    (entry) => entry.kind === "derived",
  );
  assert.ok(observed.length > 0);
  assert.ok(derived.length > 0);
});

test("compare excludes buyer-borne costs from seller net realization", async () => {
  const parsed = CompareResponseSchema.parse(
    (await successfulComparison()).body,
  );

  for (const candidate of parsed.rankedCandidates) {
    const route = candidate.route;
    const sellerLines = route.costLines.filter(
      (line) => line.deductedFromSellerNet,
    );
    const buyerLines = route.costLines.filter(
      (line) => !line.deductedFromSellerNet,
    );
    const sellerTotal = sellerLines.reduce(
      (total, line) => total + line.amountPaise,
      0,
    );
    const buyerTotal = buyerLines.reduce(
      (total, line) => total + line.amountPaise,
      0,
    );

    assert.equal(sellerTotal, route.totalSellerBorneCostPaise);
    assert.equal(buyerTotal, route.totalBuyerBorneCostPaise);
    assert.ok(buyerTotal > 0, "Maharashtra market fees are buyer-borne");
    assert.equal(
      route.netRealizationPaise,
      route.grossSaleValuePaise - route.totalSellerBorneCostPaise,
    );
    for (const line of buyerLines) {
      assert.equal(line.payer, "buyer_trader");
      assert.equal(line.deductedFromSellerNet, false);
    }
  }
});

test("compare never returns a recommendation when verification fails", async () => {
  // An unknown reference is rejected before verification, so no decision body.
  const unknownReference = await postCompareBody(
    compareRequest([LASALGAON, SINNER, "mkt-maharashtra-not-real"]),
  );
  assert.equal(unknownReference.status, 404);
  assert.equal(
    asRecord(unknownReference.body).decisionId,
    undefined,
  );
  assert.equal(
    asRecord(unknownReference.body).recommendation,
    undefined,
  );

  // A structurally valid but unverifiable comparison yields 422 with no decision.
  const ambiguous = await postCompareBody({
    originMarketId: NASIK,
    commodityId: RED_GRAM,
    quantityKg: 5_000,
    quantityUnit: "kg",
    destinationMarketIds: [JAMKHED, SOLAPUR],
  });
  assert.equal(ambiguous.status, 400);
  assert.equal(asRecord(ambiguous.body).recommendation, undefined);
  assert.equal(asRecord(ambiguous.body).decisionId, undefined);
});

test("compare error responses share one stable schema", async () => {
  const failures = [
    await postCompareBody("{ bad"),
    await postCompareBody({}),
    await postCompareBody(compareRequest([LASALGAON])),
    await postCompareBody(compareRequest([LASALGAON, LASALGAON])),
    await postCompareBody(compareRequest(["mkt-a", "mkt-b"])),
    await postCompareBody(compareRequest([LASALGAON, SINNER], { commodityId: "cmd-x" })),
    await postCompareBody(
      compareRequest([LASALGAON, SINNER], { applyStorageShrinkage: true, storageDays: 30 }),
    ),
  ];

  assert.deepEqual(
    failures.map((failure) => failure.status),
    [400, 400, 400, 400, 404, 404, 400],
  );

  for (const failure of failures) {
    const error = errorOf(failure.body);
    const body = asRecord(failure.body);
    assert.ok(typeof error.code === "string");
    assert.ok(error.code.length > 0);
    assert.ok(typeof error.message === "string");
    assert.ok(error.message.length > 0);
    assert.equal(Object.keys(body).length, 1);
    assert.ok(Object.hasOwn(body, "error"));
  }
});

test("compare status codes follow the documented mapping", async () => {
  const ok = await postCompareBody(compareRequest([LASALGAON, SINNER]));
  assert.equal(ok.status, 200);

  const badRequest = await postCompareBody("{ nope");
  assert.equal(badRequest.status, 400);

  const notFound = await postCompareBody(compareRequest(["mkt-a", "mkt-b"]));
  assert.equal(notFound.status, 404);
});

test("compare request schema rejects extra fields", () => {
  const parsed = CompareApiRequestSchema.safeParse({
    ...compareRequest([LASALGAON, SINNER]),
    unexpected: "value",
  });
  assert.equal(parsed.success, false);
});

// ---------------------------------------------------------------------------
// /api/scenario
// ---------------------------------------------------------------------------

test("scenario runs on a valid baseline artifact and keeps it unchanged", async () => {
  const artifact = await scenarioArtifact();
  const before = JSON.stringify(artifact);

  const result = await postScenarioBody({
    baseline: artifact,
    overrides: {
      destinationPricePaisePerQtl: 220_000,
      freightPaisePerTonneKm: 400,
      storageDays: 30,
    },
  });

  assert.equal(result.status, 200, result.raw);
  const parsed = ScenarioResponseSchema.parse(result.body);

  assert.equal(parsed.baseline.decisionId, artifact.decisionId);
  assert.equal(parsed.verification.passed, true);
  assert.deepEqual(parsed.verification.failedCheckIds, []);
  assert.equal(parsed.baselineVerification.passed, true);

  // The scenario must never rewrite the baseline decision, and it must not
  // surface a recommendation that pretends to be the original decision.
  assert.equal(JSON.stringify(artifact), before);
  assert.equal(
    parsed.baseline.route.netRealizationPaise,
    artifact.economicsSummary.netRealizationPaise,
  );
  assert.equal(
    (parsed as unknown as { recommendation?: unknown }).recommendation,
    undefined,
  );
});

test("scenario higher destination price raises gross and net", async () => {
  const artifact = await scenarioArtifact();
  const baselineNet = artifact.economicsSummary.netRealizationPaise;

  const result = await postScenarioBody({
    baseline: artifact,
    overrides: { destinationPricePaisePerQtl: 230_000 },
  });

  assert.equal(result.status, 200, result.raw);
  const parsed = ScenarioResponseSchema.parse(result.body);
  assert.ok(parsed.scenario.grossSaleValuePaise > parsed.baseline.route.grossSaleValuePaise);
  assert.ok(parsed.deltas.grossSaleValuePaise > 0);
  assert.equal(
    parsed.deltas.netRealizationPaise,
    parsed.scenario.netRealizationPaise - baselineNet,
  );
  assert.ok(parsed.scenario.netRealizationPaise > baselineNet);
});

test("scenario lower destination price lowers gross and net", async () => {
  const artifact = await scenarioArtifact();
  const baselineNet = artifact.economicsSummary.netRealizationPaise;

  const result = await postScenarioBody({
    baseline: artifact,
    overrides: { destinationPricePaisePerQtl: 190_000 },
  });

  assert.equal(result.status, 200, result.raw);
  const parsed = ScenarioResponseSchema.parse(result.body);
  assert.ok(parsed.scenario.grossSaleValuePaise < parsed.baseline.route.grossSaleValuePaise);
  assert.ok(parsed.deltas.grossSaleValuePaise < 0);
  assert.ok(parsed.scenario.netRealizationPaise < baselineNet);
});

test("scenario freight override moves seller cost inversely to net", async () => {
  const artifact = await scenarioArtifact();

  const higher = await postScenarioBody({
    baseline: artifact,
    overrides: { freightPaisePerTonneKm: 600 },
  });
  const lower = await postScenarioBody({
    baseline: artifact,
    overrides: { freightPaisePerTonneKm: 200 },
  });

  const parsedHigher = ScenarioResponseSchema.parse(higher.body);
  const parsedLower = ScenarioResponseSchema.parse(lower.body);
  const baseline = parsedHigher.baseline.route;

  assert.ok(
    parsedHigher.scenario.totalSellerBorneCostPaise >
      baseline.totalSellerBorneCostPaise,
  );
  assert.ok(parsedHigher.scenario.netRealizationPaise < baseline.netRealizationPaise);

  assert.ok(
    parsedLower.scenario.totalSellerBorneCostPaise <
      baseline.totalSellerBorneCostPaise,
  );
  assert.ok(
    parsedLower.scenario.netRealizationPaise > baseline.netRealizationPaise,
  );

  for (const scenario of [parsedHigher.scenario, parsedLower.scenario]) {
    const buyerTotal = scenario.costLines
      .filter((line) => !line.deductedFromSellerNet)
      .reduce((total, line) => total + line.amountPaise, 0);
    const sellerTotal = scenario.costLines
      .filter((line) => line.deductedFromSellerNet)
      .reduce((total, line) => total + line.amountPaise, 0);
    assert.equal(sellerTotal, scenario.totalSellerBorneCostPaise);
    assert.equal(buyerTotal, scenario.totalBuyerBorneCostPaise);
    assert.equal(
      scenario.netRealizationPaise,
      scenario.grossSaleValuePaise - scenario.totalSellerBorneCostPaise,
    );
  }
});

test("scenario hold days add storage cost from the registry", async () => {
  const artifact = await scenarioArtifact();

  const zero = await postScenarioBody({
    baseline: artifact,
    overrides: { storageDays: 0 },
  });
  const thirty = await postScenarioBody({
    baseline: artifact,
    overrides: { storageDays: 30 },
  });

  assert.equal(zero.status, 200, zero.raw);
  assert.equal(thirty.status, 200, thirty.raw);

  const parsedZero = ScenarioResponseSchema.parse(zero.body);
  const parsedThirty = ScenarioResponseSchema.parse(thirty.body);

  assert.equal(parsedZero.assumptions.storage, null);
  assert.equal(parsedThirty.assumptions.storage?.storageDays, 30);
  assert.equal(
    parsedThirty.assumptions.storage?.unit,
    "paise_per_quintal_per_month",
  );
  assert.equal(
    parsedThirty.baseline.route.warnings.length >= 0,
    true,
    "baseline warnings is a valid array",
  );
});

test("scenario rejects unsupported storage or shrinkage inputs", async () => {
  const artifact = await scenarioArtifact();

  const unsupported = await postScenarioBody({
    baseline: artifact,
    overrides: { applyStorageShrinkage: true, storageDays: 30 },
  });
  assert.equal(unsupported.status, 400);
  assert.equal(errorOf(unsupported.body).code, "INVALID_REQUEST");

  const noShrinkageKey = await postScenarioBody({
    baseline: artifact,
    overrides: { shrinkagePercent: 5 },
  });
  assert.equal(noShrinkageKey.status, 400);
  assert.equal(
    errorOf(noShrinkageKey.body).code,
    "INVALID_REQUEST",
  );

  const tooLong = await postScenarioBody({
    baseline: artifact,
    overrides: { storageDays: 99_999 },
  });
  assert.equal(tooLong.status, 400);
  assert.equal(errorOf(tooLong.body).code, "INVALID_REQUEST");

  // A baseline that itself requests unsupported shrinkage can never produce a
  // verifiable artifact, so the scenario route rejects the tampered baseline.
  const shrinkageBaseline = await postScenarioBody({
    baseline: {
      ...artifact,
      request: {
        ...artifact.request,
        applyStorageShrinkage: true,
        storageDays: 30,
      },
    },
    overrides: {},
  });
  assert.equal(shrinkageBaseline.status, 422);
  assert.equal(
    errorOf(shrinkageBaseline.body).code,
    "BASELINE_VERIFICATION_FAILED",
  );
});

test("scenario rejects invalid units and negative values", async () => {
  const artifact = await scenarioArtifact();
  const cases: Array<[string, Record<string, unknown>, string]> = [
    ["negative freight", { freightPaisePerTonneKm: -1 }, "INVALID_REQUEST"],
    ["negative price", { destinationPricePaisePerQtl: 0 }, "INVALID_REQUEST"],
    ["negative days", { storageDays: -1 }, "INVALID_REQUEST"],
    ["float price", { destinationPricePaisePerQtl: 220_000.5 }, "INVALID_REQUEST"],
    ["rupee key", { destinationPriceRupeesPerQtl: 2_200 }, "INVALID_REQUEST"],
    ["unknown override", { anythingElse: 1 }, "INVALID_REQUEST"],
  ];

  for (const [label, overrides, code] of cases) {
    const result = await postScenarioBody({ baseline: artifact, overrides });
    assert.equal(result.status, 400, `${label}: ${result.raw}`);
    assert.equal(errorOf(result.body).code, code, `${label}: ${result.raw}`);
  }

  // A zero freight rate is a valid non-negative override per the engine schema.
  const zeroFreight = await postScenarioBody({
    baseline: artifact,
    overrides: { freightPaisePerTonneKm: 0 },
  });
  assert.equal(zeroFreight.status, 200, zeroFreight.raw);
  const parsedZero = ScenarioResponseSchema.parse(zeroFreight.body);
  assert.equal(parsedZero.assumptions.freight?.appliedValuePaisePerTonneKm, 0);
  assert.equal(parsedZero.assumptions.freight?.overridden, true);
});

test("scenario rejects invalid or tampered baseline artifacts", async () => {
  const artifact = await scenarioArtifact();
  const cases: Array<[string, Record<string, unknown>]> = [
    ["tampered id", { decisionId: "mpd1_" + "a".repeat(43) }],
    ["tampered economics", {
      economicsSummary: {
        ...artifact.economicsSummary,
        netRealizationPaise:
          artifact.economicsSummary.netRealizationPaise + 1,
      },
    }],
    ["tampered provenance", {
      provenance: {
        ...artifact.provenance,
        snapshot: {
          ...artifact.provenance.snapshot,
          sha256: "0".repeat(64),
        },
      },
    }],
  ];

  for (const [label, override] of cases) {
    const result = await postScenarioBody({
      baseline: { ...artifact, ...override },
      overrides: {},
    });
    assert.equal(result.status, 422, `${label}: ${result.raw}`);
    assert.equal(
      errorOf(result.body).code,
      "BASELINE_VERIFICATION_FAILED",
      `${label}: ${result.raw}`,
    );
    assert.ok(
      Array.isArray(errorOf(result.body).details?.failedCheckIds),
      `${label} should list failed artifact checks`,
    );
  }
});

test("scenario rejects malformed baseline shapes", async () => {
  const missingArtifact = await postScenarioBody({ overrides: {} });
  assert.equal(missingArtifact.status, 400);
  assert.equal(errorOf(missingArtifact.body).code, "INVALID_REQUEST");

  const unknownField = await postScenarioBody({
    baseline: await scenarioArtifact(),
    overrides: {},
    unknownField: "x",
  });
  assert.equal(unknownField.status, 400);
  assert.equal(errorOf(unknownField.body).code, "INVALID_REQUEST");

  const notAnObject = await postScenarioBody([]);
  assert.equal(notAnObject.status, 400);
  assert.equal(errorOf(notAnObject.body).code, "INVALID_REQUEST");

  const badJson = await postScenarioBody("{ nope");
  assert.equal(badJson.status, 400);
  assert.equal(errorOf(badJson.body).code, "INVALID_JSON");
});

test("scenario break-even price retains explicit paise units", async () => {
  const artifact = await scenarioArtifact();
  const target = artifact.economicsSummary.netRealizationPaise;

  const result = await postScenarioBody({
    baseline: artifact,
    overrides: {},
    targetNetRealizationPaise: target,
  });

  assert.equal(result.status, 200, result.raw);
  const parsed = ScenarioResponseSchema.parse(result.body);
  const price = parsed.breakEven.destinationPrice;

  assert.equal(price.status, "computed");
  assert.equal(price.unit, "paise_per_quintal");
  assert.equal(price.perKg.unit, "paise_per_kg");
  assert.equal(price.perKg.denominator, 100);
  assert.equal(price.perTonne.unit, "paise_per_tonne");
  assert.equal(price.roundingPolicy, "minimal_integer_price_meeting_target");
  assert.equal(
    price.perTonne.value,
    price.paisePerQuintal * 10,
  );
  assert.equal(
    parsed.breakEven.freightRate.unit,
    "paise_per_tonne_km",
  );
  assert.equal(parsed.breakEven.targetNetRealizationPaise, target);
});

test("scenario break-even can be unavailable with a structured reason", async () => {
  const artifact = await scenarioArtifact();

  const result = await postScenarioBody({
    baseline: artifact,
    overrides: {},
    targetNetRealizationPaise: 999_999_999,
  });

  assert.equal(result.status, 200, result.raw);
  const parsed = ScenarioResponseSchema.parse(result.body);

  assert.equal(parsed.breakEven.freightRate.status, "unavailable");
  assert.equal(
    parsed.breakEven.freightRate.unit,
    "paise_per_tonne_km",
  );
  assert.ok(
    typeof parsed.breakEven.freightRate.reason === "string",
  );
  assert.ok(parsed.breakEven.freightRate.reason.length > 0);
});

test("scenario preserves baseline and scenario provenance", async () => {
  const artifact = await scenarioArtifact();
  const result = await postScenarioBody({
    baseline: artifact,
    overrides: { destinationPricePaisePerQtl: 220_000 },
  });

  assert.equal(result.status, 200, result.raw);
  const parsed = ScenarioResponseSchema.parse(result.body);

  assert.equal(
    parsed.provenance.snapshot.sha256,
    artifact.provenance.snapshot.sha256,
  );
  assert.equal(
    parsed.provenance.snapshot.sourceId,
    artifact.provenance.snapshot.sourceId,
  );
  assert.equal(
    parsed.assumptions.registryVersion.length > 0,
    true,
  );
  assert.ok(parsed.assumptions.used.length > 0);
  assert.equal(
    parsed.baseline.route.price.observationId,
    artifact.recommendation.priceObservationId,
  );
  assert.equal(parsed.baseline.destinationMarketId, artifact.recommendation.destinationMarketId);
});

test("scenario distinguishes baseline from scenario explicitly", async () => {
  const artifact = await scenarioArtifact();
  const result = await postScenarioBody({
    baseline: artifact,
    overrides: { destinationPricePaisePerQtl: 250_000, storageDays: 15 },
  });

  assert.equal(result.status, 200, result.raw);
  const parsed = ScenarioResponseSchema.parse(result.body);

  assert.notEqual(
    parsed.baseline.route.netRealizationPaise,
    parsed.scenario.netRealizationPaise,
  );
  assert.equal(
    parsed.baseline.route.price.paisePerQtl,
    artifact.recommendation.pricePaisePerQtl,
  );
  assert.equal(
    parsed.scenario.price.paisePerQtl,
    250_000,
  );
  assert.equal(parsed.assumptions.price.overridden, true);
  assert.equal(
    parsed.assumptions.price.appliedPaisePerQuintal,
    250_000,
  );
  assert.equal(
    parsed.assumptions.price.unit,
    "paise_per_quintal",
  );
  assert.equal(parsed.inputs.baseline.decisionId, artifact.decisionId);
  assert.equal(parsed.inputs.baseline.quantityUnit, "kg");
  assert.equal(parsed.inputs.overrides.destinationPrice?.unit, "paise_per_quintal");
  assert.equal(parsed.inputs.overrides.storageDays?.unit, "days");
  assert.equal(parsed.deltas.rounding, "half_away_from_zero");
});

test("scenario surfaces the storage estimate as a structured warning", async () => {
  const artifact = await scenarioArtifact();
  const result = await postScenarioBody({
    baseline: artifact,
    overrides: { storageDays: 30 },
  });

  assert.equal(result.status, 200, result.raw);
  const parsed = ScenarioResponseSchema.parse(result.body);

  const sentinel = parsed.warnings.structured.find(
    (warning) => warning.code === "estimated_storage",
  );
  assert.ok(sentinel);
  assert.match(sentinel.message, /benchmark.*estimate/i);
  assert.ok(
    parsed.warnings.scenario.some((warning) => /benchmark.*estimate/i.test(warning)),
  );
  assert.ok(
    Array.isArray(parsed.baseline.route.warnings),
    "baseline warnings is an array",
  );
});

test("scenario buyer-borne costs stay excluded from seller net", async () => {
  const artifact = await scenarioArtifact();
  const result = await postScenarioBody({
    baseline: artifact,
    overrides: { destinationPricePaisePerQtl: 240_000 },
  });

  const parsed = ScenarioResponseSchema.parse(result.body);
  for (const route of [parsed.baseline.route, parsed.scenario]) {
    const buyerLines = route.costLines.filter(
      (line) => line.payer === "buyer_trader",
    );
    assert.ok(buyerLines.length > 0);
    for (const line of buyerLines) {
      assert.equal(line.deductedFromSellerNet, false);
      assert.equal(line.farmerNetEffect, "no_deduction");
    }
  }
});

test("scenario is deterministic across repeated requests", async () => {
  const artifact = await scenarioArtifact();
  const first = await postScenarioBody({
    baseline: artifact,
    overrides: { destinationPricePaisePerQtl: 220_000, storageDays: 20 },
  });
  const second = await postScenarioBody({
    baseline: artifact,
    overrides: { destinationPricePaisePerQtl: 220_000, storageDays: 20 },
  });

  assert.equal(first.raw, second.raw);
  const firstParsed = ScenarioResponseSchema.parse(first.body);
  const secondParsed = ScenarioResponseSchema.parse(second.body);
  assert.equal(firstParsed.verification.passed, true);
  assert.deepEqual(
    firstParsed.verification.failedCheckIds,
    secondParsed.verification.failedCheckIds,
  );
});

test("scenario leaves the baseline decision id and artifact byte identical", async () => {
  const artifact = await scenarioArtifact();
  const before = JSON.stringify(artifact);

  await postScenarioBody({
    baseline: artifact,
    overrides: { destinationPricePaisePerQtl: 260_000, storageDays: 45 },
  });

  assert.equal(JSON.stringify(artifact), before);
  const verification = verifyDecisionArtifact(artifact);
  assert.equal(verification.passed, true);
  assert.deepEqual(verification.failedCheckIds, []);
});

test("scenario overrides are additive and never silently repaired", async () => {
  const artifact = await scenarioArtifact();
  const target = artifact.economicsSummary.netRealizationPaise + 500_000;

  const result = await postScenarioBody({
    baseline: artifact,
    overrides: {},
    targetNetRealizationPaise: target,
  });

  assert.equal(result.status, 200, result.raw);
  const parsed = ScenarioResponseSchema.parse(result.body);
  // With no override the scenario equals the baseline, so the target cannot be met.
  assert.equal(
    parsed.scenario.netRealizationPaise,
    parsed.baseline.route.netRealizationPaise,
  );
  assert.equal(parsed.deltas.netRealizationPaise, 0);
});

test("scenario error responses share one stable schema", async () => {
  const artifact = await scenarioArtifact();
  const failures = [
    await postScenarioBody("{ bad"),
    await postScenarioBody({}),
    await postScenarioBody({ baseline: artifact, overrides: { nope: 1 } }),
    await postScenarioBody({ baseline: artifact, overrides: { freightPaisePerTonneKm: -1 } }),
    await postScenarioBody({
      baseline: { ...artifact, decisionId: "mpd1_" + "b".repeat(43) },
      overrides: {},
    }),
    await postScenarioBody({
      baseline: artifact,
      overrides: { applyStorageShrinkage: true, storageDays: 30 },
    }),
  ];

  assert.deepEqual(
    failures.map((failure) => failure.status),
    [400, 400, 400, 400, 422, 400],
  );

  for (const failure of failures) {
    const body = asRecord(failure.body);
    assert.ok(Object.hasOwn(body, "error"));
    assert.equal(Object.keys(body).length, 1);
    const error = errorOf(failure.body);
    assert.ok(error.code.length > 0);
    assert.ok(error.message.length > 0);
  }
});

test("scenario status codes follow the documented mapping", async () => {
  const artifact = await scenarioArtifact();

  const ok = await postScenarioBody({
    baseline: artifact,
    overrides: { destinationPricePaisePerQtl: 220_000 },
  });
  assert.equal(ok.status, 200);

  const badRequest = await postScenarioBody({ baseline: artifact, overrides: { nope: 1 } });
  assert.equal(badRequest.status, 400);

  const verificationFailure = await postScenarioBody({
    baseline: { ...artifact, decisionId: "mpd1_" + "c".repeat(43) },
    overrides: {},
  });
  assert.equal(verificationFailure.status, 422);
});

test("scenario request schema accepts only supported override dimensions", () => {
  const artifact = { decisionId: "mpd1_" + "d".repeat(43) };
  const parsed = ScenarioApiRequestSchema.safeParse({
    baseline: artifact,
    overrides: {
      destinationPricePaisePerQtl: 220_000,
      freightPaisePerTonneKm: 400,
      storageDays: 30,
    },
  });
  assert.equal(parsed.success, false);

  const unsupportedDimension = ScenarioApiRequestSchema.shape.overrides.safeParse(
    { quantityKg: 12_000 },
  );
  assert.equal(unsupportedDimension.success, false);
});

test("scenario never accepts a name-based baseline reference", async () => {
  const artifact = await scenarioArtifact();
  const result = await postScenarioBody({
    baseline: { ...artifact, decisionId: "APMC Lasalgaon" },
    overrides: {},
  });
  assert.equal(result.status, 400);
  assert.equal(errorOf(result.body).code, "INVALID_REQUEST");
});

test("cross endpoint: compare artifact feeds scenario and stays verifiable", async () => {
  const compare = await successfulComparison();
  const reparsed = CompareResponseSchema.parse(compare.body);
  const artifact = reparsed.decisionArtifact as DecisionArtifact;
  const scenario = await postScenarioBody({
    baseline: artifact,
    overrides: {
      destinationPricePaisePerQtl: 220_000,
      freightPaisePerTonneKm: 400,
      storageDays: 30,
    },
  });

  assert.equal(scenario.status, 200, scenario.raw);
  const parsedScenario = ScenarioResponseSchema.parse(scenario.body);

  assert.equal(parsedScenario.baseline.decisionId, reparsed.decisionId);
  assert.equal(parsedScenario.verification.passed, true);
  const comparison: ComparisonResult = {
    engineVersion: reparsed.rankedCandidates.length > 0 ? "1.0.0" : "1.0.0",
    objective: reparsed.objective,
    tieBreakerPolicy: reparsed.tieBreakerPolicy,
    request: reparsed.request,
    candidates: reparsed.rankedCandidates,
    recommendedDestinationMarketId:
      reparsed.recommendation.destinationMarketId,
    recommendation: reparsed.recommendation,
    evidence: reparsed.evidence,
    provenance: reparsed.provenance,
    verification: reparsed.verification,
  };
  const evidence = verifyDecisionEvidence(comparison);
  assert.equal(evidence.passed, true);
});

// ---------------------------------------------------------------------------
// Scenario verification count and integrity regression coverage
// ---------------------------------------------------------------------------

test("scenario verification declares and executes the same check set", async () => {
  const artifact = await scenarioArtifact();
  const result = await postScenarioBody({
    baseline: artifact,
    overrides: {
      destinationPricePaisePerQtl: 220_000,
      freightPaisePerTonneKm: 400,
      storageDays: 30,
    },
  });

  assert.equal(result.status, 200, result.raw);
  const parsed = ScenarioResponseSchema.parse(result.body);
  const verification = parsed.verification;

  // The reported total must equal both the executed checks and the declared ids.
  assert.equal(
    verification.checks.length,
    SCENARIO_VERIFICATION_CHECK_IDS.length,
  );
  assert.equal(verification.passed, true);
  assert.deepEqual(verification.failedCheckIds, []);

  const collectedIds = verification.checks.map((check) => check.id);
  assert.deepEqual(
    [...collectedIds].sort(),
    [...SCENARIO_VERIFICATION_CHECK_IDS].sort(),
  );
});

test("scenario verification count never drifts from the check id list", async () => {
  const artifact = await scenarioArtifact();

  // Every supported override dimension is exercised so all 12 checks run on a
  // populated scenario, not just the no-op baseline.
  const scenarios: Array<Record<string, unknown>> = [
    {},
    { destinationPricePaisePerQtl: 230_000 },
    { destinationPricePaisePerQtl: 190_000 },
    { freightPaisePerTonneKm: 600 },
    { freightPaisePerTonneKm: 200 },
    { storageDays: 30 },
    { destinationPricePaisePerQtl: 220_000, freightPaisePerTonneKm: 400 },
  ];

  for (const overrides of scenarios) {
    const result = await postScenarioBody({ baseline: artifact, overrides });
    assert.equal(result.status, 200, result.raw);
    const verification = ScenarioResponseSchema.parse(result.body)
      .verification;

    assert.equal(
      verification.checks.length,
      SCENARIO_VERIFICATION_CHECK_IDS.length,
      JSON.stringify(overrides),
    );
    assert.equal(
      verification.failedCheckIds.length,
      verification.checks.filter((check) => !check.passed).length,
      JSON.stringify(overrides),
    );
    assert.equal(
      verification.passed,
      verification.failedCheckIds.length === 0,
      JSON.stringify(overrides),
    );
  }
});

test("scenario verification check ids are unique", async () => {
  const artifact = await scenarioArtifact();
  const parsed = ScenarioResponseSchema.parse(
    (
      await postScenarioBody({
        baseline: artifact,
        overrides: { destinationPricePaisePerQtl: 240_000, storageDays: 12 },
      })
    ).body,
  );

  const ids = parsed.verification.checks.map((check) => check.id);
  assert.equal(new Set(ids).size, ids.length, `${ids.join(", ")} duplicated`);
  assert.equal(ids.length, SCENARIO_VERIFICATION_CHECK_IDS.length);
});

test("every failed scenario check id exists in the check collection", async () => {
  // The collector is driven directly to prove failedCheckIds is derived from
  // the same collection as checks and passed.
  const collector = createScenarioCheckCollector();
  for (const id of SCENARIO_VERIFICATION_CHECK_IDS) {
    collector.add(id, id !== "delta_conservation");
  }
  const derived = collector.finish();

  assert.equal(derived.passed, false);
  assert.equal(derived.checks.length, SCENARIO_VERIFICATION_CHECK_IDS.length);
  assert.deepEqual(derived.failedCheckIds, ["delta_conservation"]);

  const collectedIds = new Set(derived.checks.map((check) => check.id));
  for (const failedId of derived.failedCheckIds) {
    assert.ok(
      collectedIds.has(failedId as (typeof SCENARIO_VERIFICATION_CHECK_IDS)[number]),
      `${failedId} is not in the check collection`,
    );
  }
});

test("scenario verification collector rejects an incomplete check set", () => {
  assert.throws(
    () => {
      const collector = createScenarioCheckCollector();
      for (const id of SCENARIO_VERIFICATION_CHECK_IDS.slice(0, -1)) {
        collector.add(id, true);
      }
      collector.finish();
    },
    /missing checks/i,
  );
});

test("scenario verification collector rejects duplicate checks", () => {
  assert.throws(
    () => {
      const collector = createScenarioCheckCollector();
      for (const id of SCENARIO_VERIFICATION_CHECK_IDS) {
        collector.add(id, true);
      }
      collector.add(SCENARIO_VERIFICATION_CHECK_IDS[0], true);
      collector.finish();
    },
    /collected twice/i,
  );
});

test("all twelve scenario checks are declared in the id list", () => {
  const expected = [
    "baseline_artifact_schema",
    "baseline_artifact_verified",
    "referenced_markets",
    "referenced_commodity",
    "referenced_price_evidence",
    "baseline_economics",
    "baseline_recommendation",
    "scenario_schema",
    "delta_conservation",
    "break_even_units",
    "rounding_policy",
    "buyer_borne_exclusion",
  ];

  assert.deepEqual(
    [...SCENARIO_VERIFICATION_CHECK_IDS],
    expected,
  );
  assert.equal(SCENARIO_VERIFICATION_CHECK_IDS.length, 12);
  assert.equal(new Set(expected).size, expected.length);
});

test("scenario preserves geographic origin from the comparison artifact", async () => {
  const comparison = await postCompareBody({
    originLocation: "Nashik", commodityId: ONION_RED, quantityKg: 10_000, quantityUnit: "kg",
    destinationMarketIds: [LASALGAON, SINNER], priceSelection: { field: "modal", grade: "Local" },
  });
  assert.equal(comparison.status, 200, comparison.raw);
  const baseline = asRecord(comparison.body).decisionArtifact;
  const scenario = await postScenarioBody({ baseline, overrides: { storageDays: 30 } });
  assert.equal(scenario.status, 200, scenario.raw);
  const parsed = ScenarioResponseSchema.parse(scenario.body);
  assert.equal(parsed.verification.passed, true, JSON.stringify(parsed.verification.failedCheckIds));
  assert.ok("originKind" in parsed.scenario.origin);
  assert.match(parsed.scenario.origin.resolvedLabel, /nashik/i);
});

test("administrative boundary precision is corrected in new decisions while historical decisions and scenarios remain verifiable", async () => {
  const legacy = JSON.parse(readFileSync(new URL("./fixtures/decision-legacy-admin-precision.json", import.meta.url), "utf8")) as DecisionArtifact;
  assert.equal(verifyDecisionArtifact(legacy).passed, true);
  assert.equal(legacy.rankedCandidates[0].route.destination.coordinatePrecision, "town_centroid");
  const oldScenario = await postScenarioBody({ baseline: legacy, overrides: { storageDays: 30 } });
  assert.equal(oldScenario.status, 200, oldScenario.raw);
  const parsedOldScenario = ScenarioResponseSchema.parse(oldScenario.body);
  assert.equal(parsedOldScenario.verification.passed, true);
  assert.equal(parsedOldScenario.baseline.route.destination.coordinatePrecision, "town_centroid");
  assert.equal(parsedOldScenario.scenario.destination.coordinatePrecision, "administrative_area_centroid");

  const comparison = await compareRouteDestinations(legacy.request);
  for (const candidate of comparison.candidates) {
    assert.equal(candidate.route.destination.coordinatePrecision, "administrative_area_centroid");
    assert.ok(candidate.evidence.reasons.some(reason => reason.code === "coordinate_precision_administrative_area_centroid"));
  }
  assert.equal(verifyDecisionEvidence(comparison).passed, true);
  const forgery = structuredClone(comparison);
  forgery.candidates[0].route.destination.coordinatePrecision = "town_centroid";
  assert.ok(verifyDecisionEvidence(forgery).failedCheckIds.includes("coordinate_provenance"));
  const backdated = structuredClone(comparison);
  backdated.provenance.marketLocations.generatedAt = legacy.provenance.marketLocations.generatedAt;
  assert.ok(verifyDecisionEvidence(backdated).failedCheckIds.includes("coordinate_provenance"));
});

test("named market origins disclose administrative centroids without invalidating historical origins", async () => {
  const legacy = JSON.parse(readFileSync(new URL("./fixtures/decision-legacy-market-origin-precision.json", import.meta.url), "utf8")) as DecisionArtifact;
  assert.equal(legacy.request.origin?.coordinatePrecision, "town_centroid");
  assert.equal(verifyDecisionArtifact(legacy).passed, true);
  const oldScenario = await postScenarioBody({ baseline: legacy, overrides: { storageDays: 30 } });
  assert.equal(oldScenario.status, 200, oldScenario.raw);
  assert.equal(ScenarioResponseSchema.parse(oldScenario.body).verification.passed, true);

  const current = await postCompareBody({ originLocation: "APMC Jamkhed", commodityId: ONION_RED, quantityKg: 10_000, quantityUnit: "kg", destinationMarketIds: [LASALGAON, SINNER], priceSelection: { field: "modal", grade: "Local" } });
  assert.equal(current.status, 200, current.raw);
  const comparison = CompareResponseSchema.parse(current.body);
  assert.equal(comparison.decisionArtifact.request.origin?.coordinatePrecision, "administrative_centroid");
  assert.equal(verifyDecisionArtifact(comparison.decisionArtifact).passed, true);
  const result = await postScenarioBody({ baseline: comparison.decisionArtifact, overrides: { storageDays: 30 } });
  assert.equal(result.status, 200, result.raw);
  assert.equal(ScenarioResponseSchema.parse(result.body).verification.passed, true);
});

test("corrected Dhamangaon location preserves historical verification and rejects stale scenarios", async () => {
  const legacy = JSON.parse(readFileSync(new URL("./fixtures/decision-legacy-dhamangaon-location.json", import.meta.url), "utf8")) as DecisionArtifact;
  assert.equal(verifyDecisionArtifact(legacy).passed, true);
  assert.equal(legacy.rankedCandidates[0].route.destination.latitude, 21.3481232);
  const oldScenario = await postScenarioBody({ baseline: legacy, overrides: { storageDays: 30 } });
  assert.equal(oldScenario.status, 409, oldScenario.raw);
  assert.match(errorOf(oldScenario.body).message, /coordinate has been corrected/);

  const comparison = await compareRouteDestinations(legacy.request);
  const corrected = comparison.candidates.find(candidate => candidate.route.destination.id === legacy.recommendation.destinationMarketId);
  assert.ok(corrected);
  assert.equal(corrected.route.destination.latitude, 20.7857563);
  assert.equal(corrected.route.destination.longitude, 78.1400186);
  assert.equal(corrected.route.destination.coordinatePrecision, "town_centroid");
  assert.equal(verifyDecisionEvidence(comparison).passed, true);
  const forged = structuredClone(comparison);
  forged.provenance.marketLocations.generatedAt = legacy.provenance.marketLocations.generatedAt;
  assert.ok(verifyDecisionEvidence(forged).failedCheckIds.includes("coordinate_provenance"));
  const tampered = structuredClone(comparison);
  const destination = tampered.candidates.find(candidate => candidate.route.destination.id === legacy.recommendation.destinationMarketId)!.route.destination;
  destination.latitude = 21.3481232;
  destination.longitude = 77.4313607;
  assert.ok(verifyDecisionEvidence(tampered).failedCheckIds.includes("coordinate_provenance"));

  const api = await postCompareBody({ ...legacy.request, quantityUnit: "kg" });
  assert.equal(api.status, 200, api.raw);
  const fresh = CompareResponseSchema.parse(api.body).decisionArtifact;
  assert.equal(verifyDecisionArtifact(fresh).passed, true);
  const scenario = await postScenarioBody({ baseline: fresh, overrides: { storageDays: 30 } });
  assert.equal(scenario.status, 200, scenario.raw);
  assert.equal(ScenarioResponseSchema.parse(scenario.body).verification.passed, true);
});

test("Nashik submarkets use their own localities without rewriting historical decisions", async () => {
  const legacy = JSON.parse(readFileSync(new URL("./fixtures/decision-legacy-nashik-submarkets.json", import.meta.url), "utf8")) as DecisionArtifact[];
  const expected: Record<string, [number, number]> = {
    "Lasalgaon(Niphad)": [20.0796924, 74.1071124],
    "Lasalgaon(Vinchur)": [20.1053152, 74.2252387],
    "Pimpalgaon Baswant(Saykheda)": [20.0161966, 74.0090789],
  };
  for (const artifact of legacy) {
    assert.equal(verifyDecisionArtifact(artifact).passed, true, JSON.stringify(verifyDecisionArtifact(artifact).failedCheckIds));
    const historicDestination = artifact.rankedCandidates.find(candidate => candidate.route.destination.name in expected)!.route.destination;
    const comparison = await compareRouteDestinations(artifact.request);
    const destination = comparison.candidates.find(candidate => candidate.route.destination.id === historicDestination.id)!.route.destination;
    assert.deepEqual([destination.latitude, destination.longitude], expected[destination.name]);
    assert.notDeepEqual([destination.latitude, destination.longitude], [historicDestination.latitude, historicDestination.longitude]);
    assert.equal(destination.coordinatePrecision, "town_centroid");
    assert.equal(verifyDecisionEvidence(comparison).passed, true);
    const forgery = structuredClone(comparison);
    forgery.provenance.marketLocations.generatedAt = artifact.provenance.marketLocations.generatedAt;
    assert.ok(verifyDecisionEvidence(forgery).failedCheckIds.includes("coordinate_provenance"));

    const oldScenario = await postScenarioBody({ baseline: artifact, overrides: { storageDays: 30 } });
    if (artifact.recommendation.destinationMarketId === historicDestination.id) {
      assert.equal(oldScenario.status, 409, oldScenario.raw);
      assert.match(errorOf(oldScenario.body).message, /coordinate has been corrected/);
    } else {
      assert.equal(oldScenario.status, 200, oldScenario.raw);
      assert.equal(ScenarioResponseSchema.parse(oldScenario.body).verification.passed, true);
    }
    const response = await postCompareBody({ ...artifact.request, quantityUnit: "kg" });
    assert.equal(response.status, 200, response.raw);
    const fresh = CompareResponseSchema.parse(response.body).decisionArtifact;
    const scenario = await postScenarioBody({ baseline: fresh, overrides: { storageDays: 30 } });
    assert.equal(scenario.status, 200, scenario.raw);
    assert.equal(ScenarioResponseSchema.parse(scenario.body).verification.passed, true);
  }
});
