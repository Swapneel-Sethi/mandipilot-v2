import assert from "node:assert/strict";
import test from "node:test";
import {
  ComparisonRequestSchema,
  compareRankingFacts,
  compareRouteDestinations,
  verifyDecisionEvidence,
  type ComparisonResult,
  type RankingFacts,
} from "../lib/economics/compare.ts";
import { RouteEconomicsError } from "../lib/economics/route.ts";

const NASHIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const LASALGAON = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const SINNER = "mkt-maharashtra-nashik-apmc-sinner-baea073944";
const YEOLA = "mkt-maharashtra-nashik-apmc-yeola-2aa55a40f2";
const NANDGAON = "mkt-maharashtra-nashik-apmc-nandgaon-fa1072c3a8";
const JAMKHED = "mkt-maharashtra-ahilyanagar-apmc-jamkhed-33b4b499b2";
const SOLAPUR = "mkt-maharashtra-solapur-apmc-solapur-8d4dd1e726";
const DEVALA = "mkt-maharashtra-nashik-apmc-devala-4cc3f231de";

const ONION_RED = "cmd-onion-red-4d86651905";
const RED_GRAM = "cmd-red-gram-arhar-tur-whole-other-6c648ed535";

function demoRequest() {
  return {
    originMarketId: NASHIK,
    commodityId: ONION_RED,
    quantityKg: 10_000,
    destinationMarketIds: [LASALGAON, SINNER, YEOLA, NANDGAON],
    priceSelection: { field: "modal" as const },
  };
}

function cloneResult(result: ComparisonResult): ComparisonResult {
  return structuredClone(result);
}

async function expectRouteError(
  run: () => unknown,
  code: string,
): Promise<RouteEconomicsError> {
  try {
    await run();
  } catch (error) {
    assert.ok(
      error instanceof RouteEconomicsError,
      `Expected RouteEconomicsError, received ${String(error)}`,
    );
    assert.equal(error.code, code);
    return error;
  }
  assert.fail(`Expected route error ${code}`);
}

test("ranks four candidates by seller net realization, not headline price", async () => {
  const result = await compareRouteDestinations(demoRequest());

  assert.equal(result.engineVersion, "1.0.0");
  assert.equal(result.objective, "maximize_seller_net_realization");
  assert.deepEqual(result.tieBreakerPolicy, [
    "higher_net_realization_paise",
    "higher_net_paise_per_kg",
    "lower_seller_borne_cost_paise",
    "shorter_distance_metres",
    "ascending_destination_market_id",
  ]);

  assert.equal(result.candidates.length, 4);
  assert.deepEqual(
    result.candidates.map((candidate) => candidate.route.destination.name),
    [
      "APMC Sinner",
      "APMC Lasalgaon",
      "APMC Yeola",
      "APMC Nandgaon",
    ],
  );
  assert.deepEqual(
    result.candidates.map((candidate) => candidate.rank),
    [1, 2, 3, 4],
  );

  for (let index = 1; index < result.candidates.length; index += 1) {
    const previous = result.candidates[index - 1];
    const current = result.candidates[index];
    assert.ok(previous !== undefined);
    assert.ok(current !== undefined);
    assert.ok(
      previous.route.netRealizationPaise >=
        current.route.netRealizationPaise,
    );
  }

  assert.equal(result.recommendedDestinationMarketId, SINNER);
  assert.equal(result.recommendation.rank, 1);
  assert.equal(
    result.recommendation.selectionBasis,
    "highest_net_realization",
  );
  assert.equal(
    result.recommendation.netRealizationPaise,
    result.candidates[0]?.route.netRealizationPaise,
  );

  const yeola = result.candidates.find(
    (candidate) => candidate.route.destination.id === YEOLA,
  );
  const nandgaon = result.candidates.find(
    (candidate) => candidate.route.destination.id === NANDGAON,
  );
  assert.ok(yeola);
  assert.ok(nandgaon);
  assert.equal(
    yeola.route.price.paisePerQtl,
    nandgaon.route.price.paisePerQtl,
  );
  assert.ok(yeola.route.distance.metres < nandgaon.route.distance.metres);
  assert.ok(
    yeola.route.netRealizationPaise > nandgaon.route.netRealizationPaise,
  );
  assert.ok(yeola.rank < nandgaon.rank);

  assert.equal(result.verification.passed, true);
  assert.deepEqual(result.verification.failedCheckIds, []);
  assert.equal(verifyDecisionEvidence(result).passed, true);
});

test("enforces the two candidate minimum and four candidate maximum", async () => {
  const two = await compareRouteDestinations({
    ...demoRequest(),
    destinationMarketIds: [LASALGAON, SINNER],
  });
  assert.equal(two.candidates.length, 2);
  assert.equal(two.verification.passed, true);

  await assert.rejects(async () =>
    await compareRouteDestinations({
      ...demoRequest(),
      destinationMarketIds: [LASALGAON],
    }),
  );
  await assert.rejects(async () =>
    await compareRouteDestinations({
      ...demoRequest(),
      destinationMarketIds: [
        LASALGAON,
        SINNER,
        YEOLA,
        NANDGAON,
        "mkt-does-not-exist",
      ],
    }),
  );
  await assert.rejects(async () =>
    await compareRouteDestinations({
      ...demoRequest(),
      destinationMarketIds: [LASALGAON, LASALGAON],
    }),
  );
});

test("tie breakers are deterministic for equal net realization", () => {
  const base: RankingFacts = {
    destinationMarketId: "mkt-alpha",
    netRealizationPaise: 1_000_000,
    netPerKgPaise: 1_000,
    totalSellerBorneCostPaise: 100_000,
    distanceMetres: 50_000,
  };

  assert.ok(
    compareRankingFacts(base, {
      ...base,
      destinationMarketId: "mkt-beta",
      netRealizationPaise: 999_999,
    }) < 0,
  );

  assert.ok(
    compareRankingFacts(base, {
      ...base,
      destinationMarketId: "mkt-beta",
      netPerKgPaise: 999,
    }) < 0,
  );

  assert.ok(
    compareRankingFacts(base, {
      ...base,
      destinationMarketId: "mkt-beta",
      totalSellerBorneCostPaise: 100_001,
    }) < 0,
  );

  assert.ok(
    compareRankingFacts(base, {
      ...base,
      destinationMarketId: "mkt-beta",
      distanceMetres: 50_001,
    }) < 0,
  );

  assert.ok(
    compareRankingFacts(
      { ...base, destinationMarketId: "mkt-a" },
      { ...base, destinationMarketId: "mkt-b" },
    ) < 0,
  );
  assert.equal(
    compareRankingFacts(base, { ...base }),
    0,
  );

  const equalNet = [base, { ...base }].sort(compareRankingFacts);
  assert.equal(equalNet.length, 2);
});

test("grades evidence from observable route facts", async () => {
  const implicit = await compareRouteDestinations(demoRequest());
  for (const candidate of implicit.candidates) {
    assert.equal(candidate.evidence.level, "low");
    assert.ok(
      candidate.evidence.reasons.some(
        (reason) => reason.code === "snapshot_price_observed",
      ),
    );
    assert.ok(
      candidate.evidence.reasons.some(
        (reason) => reason.code === "unambiguous_single_grade",
      ),
    );
    assert.ok(
      candidate.evidence.reasons.some(
        (reason) =>
          reason.code === "coordinate_precision_town_centroid",
      ),
    );
    assert.ok(
      candidate.evidence.reasons.some(
        (reason) => reason.code === "distance_estimated_haversine",
      ),
    );
  }

  const explicit = await compareRouteDestinations({
    ...demoRequest(),
    destinationMarketIds: [LASALGAON, SINNER],
    priceSelection: { field: "modal", grade: "Local" },
  });
  for (const candidate of explicit.candidates) {
    assert.equal(candidate.evidence.level, "medium");
    assert.ok(
      candidate.evidence.reasons.some(
        (reason) => reason.code === "explicit_price_grade_selected",
      ),
    );
  }
});

test("rejects unresolved destination markets", async () => {
  const error = await expectRouteError(
    async () =>
      await compareRouteDestinations({
        ...demoRequest(),
        destinationMarketIds: [LASALGAON, DEVALA],
      }),
    "UNRESOLVED_MARKET",
  );

  assert.equal(error.details.marketId, DEVALA);
  assert.equal(error.details.role, "destination");
});

test("rejects ambiguous multi-grade prices unless explicitly selected", async () => {
  await expectRouteError(
    async () =>
      await compareRouteDestinations({
        originMarketId: NASHIK,
        commodityId: RED_GRAM,
        quantityKg: 5_000,
        destinationMarketIds: [JAMKHED, SOLAPUR],
      }),
    "PRICE_SELECTION_AMBIGUOUS",
  );

  const selected = await compareRouteDestinations({
    originMarketId: NASHIK,
    commodityId: RED_GRAM,
    quantityKg: 5_000,
    destinationMarketIds: [JAMKHED, SOLAPUR],
    priceSelection: { field: "modal", grade: "FAQ" },
  });
  assert.equal(selected.verification.passed, true);
  assert.ok(
    selected.candidates.every(
      (candidate) => candidate.route.price.grade === "FAQ",
    ),
  );

  const tampered = cloneResult(selected);
  const selection = tampered.request.priceSelection;
  assert.ok(selection);
  delete selection.grade;
  const verification = verifyDecisionEvidence(tampered);
  assert.equal(verification.passed, false);
  assert.ok(verification.failedCheckIds.includes("price_selection_ambiguity"));
});

test("detects an invalid recommendation", async () => {
  const result = cloneResult(await compareRouteDestinations(demoRequest()));
  const second = result.candidates[1];
  assert.ok(second);
  result.recommendedDestinationMarketId = second.route.destination.id;

  const verification = verifyDecisionEvidence(result);
  assert.equal(verification.passed, false);
  assert.ok(verification.failedCheckIds.includes("recommendation_rank"));
  assert.ok(verification.failedCheckIds.includes("ranking_policy"));
  assert.ok(verification.failedCheckIds.includes("recommendation_rationale"));
});

test("detects coordinate provenance failures", async () => {
  const result = cloneResult(await compareRouteDestinations(demoRequest()));
  const candidate = result.candidates[0];
  assert.ok(candidate);
  candidate.route.destination.coordinateSourceUrl =
    "https://www.openstreetmap.org/node/999999999";

  const verification = verifyDecisionEvidence(result);
  assert.equal(verification.passed, false);
  assert.ok(verification.failedCheckIds.includes("coordinate_provenance"));
});

test("detects snapshot provenance failures", async () => {
  const result = cloneResult(await compareRouteDestinations(demoRequest()));
  result.provenance.snapshot.sha256 = "0".repeat(64);

  const verification = verifyDecisionEvidence(result);
  assert.equal(verification.passed, false);
  assert.ok(verification.failedCheckIds.includes("snapshot_provenance"));
});

test("detects arithmetic invariant failures", async () => {
  const result = cloneResult(await compareRouteDestinations(demoRequest()));
  const candidate = result.candidates[0];
  assert.ok(candidate);
  candidate.route.netRealizationPaise += 1;

  const verification = verifyDecisionEvidence(result);
  assert.equal(verification.passed, false);
  assert.ok(verification.failedCheckIds.includes("route_arithmetic"));
  assert.ok(verification.failedCheckIds.includes("recommendation_rationale"));
});

test("validates every price against the validated snapshot", async () => {
  const result = cloneResult(await compareRouteDestinations(demoRequest()));
  const candidate = result.candidates[0];
  assert.ok(candidate);
  candidate.route.price.observationId = "obs-00000000000000000000";

  const verification = verifyDecisionEvidence(result);
  assert.equal(verification.passed, false);
  assert.ok(verification.failedCheckIds.includes("snapshot_price_evidence"));
});

test("rejects recommendation numeric claims unsupported by route facts", async () => {
  const result = cloneResult(await compareRouteDestinations(demoRequest()));
  result.recommendation.netRealizationPaise += 1;

  const verification = verifyDecisionEvidence(result);
  assert.equal(verification.passed, false);
  assert.ok(verification.failedCheckIds.includes("recommendation_rationale"));
});

test("rejects structurally invalid comparison payloads", () => {
  const verification = verifyDecisionEvidence({ objective: "wrong" });
  assert.equal(verification.passed, false);
  assert.deepEqual(verification.failedCheckIds, ["payload_schema"]);
  assert.equal(verification.checks.length, 1);
  assert.ok(verification.checks[0]?.failureReason);
});

test("produces deterministic, repeatable comparisons", async () => {
  const first = await compareRouteDestinations(demoRequest());
  const second = await compareRouteDestinations(demoRequest());
  assert.deepEqual(first, second);

  const rerun = verifyDecisionEvidence(first);
  assert.deepEqual(rerun, first.verification);

  assert.equal(
    ComparisonRequestSchema.safeParse(demoRequest()).success,
    true,
  );
  assert.equal(
    ComparisonRequestSchema.safeParse({
      ...demoRequest(),
      destinationMarketIds: [LASALGAON],
    }).success,
    false,
  );
});
