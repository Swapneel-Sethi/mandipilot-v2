import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import test from "node:test";

import {
  ARTIFACT_VERIFICATION_CHECK_IDS,
  DECISION_ARTIFACT_ERROR_CODES,
  DecisionArtifactError,
  DecisionArtifactSchema,
  type DecisionArtifact,
  DECISION_ARTIFACT_VERSION,
  DECISION_ID_ALGORITHM,
  DECISION_ID_PREFIX,
  DECISION_ID_VERSION,
  SCENARIO_AVAILABILITY_STATUS,
  SCENARIO_SUPPORTED_OVERRIDES,
  canonicalizeDecisionIdentity,
  createDecisionArtifact,
  decodeDecisionId,
  encodeDecisionId,
  verifyDecisionArtifact,
} from "../lib/decision/artifact.ts";

import { compareRouteDestinations } from "../lib/economics/compare.ts";

import type { ComparisonResult } from "../lib/economics/compare.ts";

import { assumptionRegistry } from "../lib/economics/assumptions.ts";

const NASIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const LASALGAON = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const SINNER = "mkt-maharashtra-nashik-apmc-sinner-baea073944";
const YEOLA = "mkt-maharashtra-nashik-apmc-yeola-2aa55a40f2";
const ONION_RED = "cmd-onion-red-4d86651905";
const RED_GRAM = "cmd-red-gram-arhar-tur-whole-other-6c648ed535";
const JAMKHED = "mkt-maharashtra-ahilyanagar-apmc-jamkhed-33b4b499b2";
const SOLAPUR = "mkt-maharashtra-solapur-apmc-solapur-8d4dd1e726";
const KHAMGAON = "mkt-maharashtra-buldhana-apmc-khamgaon-a9f205c1c3";
const CREATED_AT = "2026-12-11T18:30:00.000Z";

async function onionComparison(): Promise<ComparisonResult> {
  return await compareRouteDestinations({
    originMarketId: NASIK,
    commodityId: ONION_RED,
    quantityKg: 10_000,
    destinationMarketIds: [LASALGAON, SINNER],
    priceSelection: { field: "modal", grade: "Local" },
  });
}

async function fixtureArtifact(): Promise<DecisionArtifact> {
  return createDecisionArtifact({
    comparison: await onionComparison(),
    createdAt: CREATED_AT,
  });
}

function core(comparison: ComparisonResult, artifact: DecisionArtifact) {
  return {
    artifactVersion: DECISION_ARTIFACT_VERSION,
    request: {
      ...comparison.request,
      destinationMarketIds: [...comparison.request.destinationMarketIds].sort(),
    },
    rankedCandidates: comparison.candidates,
    recommendation: comparison.recommendation,
    evidence: comparison.evidence,
    verification: comparison.verification,
    provenance: comparison.provenance,
    economicsSummary: artifact.economicsSummary,
    scenarioAvailability: artifact.scenarioAvailability,
    objective: artifact.objective,
    tieBreakerPolicy: artifact.tieBreakerPolicy,
  };
}

function cloneArtifact(artifact: DecisionArtifact): DecisionArtifact {
  return structuredClone(artifact);
}

test("a v1.0 historical decision remains verifiable after adding fallback estimates", () => {
  const artifact = JSON.parse(readFileSync(new URL("./fixtures/decision-engine-1.0.json", import.meta.url), "utf8"));
  assert.equal(artifact.economicsSummary.calculation.routeEngineVersion, "1.0.0");
  const verification = verifyDecisionArtifact(artifact);
  assert.equal(verification.passed, true, verification.failedCheckIds.join(", "));
});

test("a v1.1 historical decision remains verifiable", () => {
  const artifact = JSON.parse(readFileSync(new URL("./fixtures/decision-engine-1.1.json", import.meta.url), "utf8"));
  const verification = verifyDecisionArtifact(artifact);
  assert.equal(verification.passed, true, verification.failedCheckIds.join(", "));
});

test("a v1.2 historical decision remains verifiable", () => {
  const artifact = JSON.parse(readFileSync(new URL("./fixtures/decision-engine-1.2.json", import.meta.url), "utf8"));
  const verification = verifyDecisionArtifact(artifact);
  assert.equal(verification.passed, true, verification.failedCheckIds.join(", "));
});

test("creates a schema-valid artifact from an engine comparison", async () => {
  const artifact = await fixtureArtifact();
  assert.equal(artifact.artifactVersion, DECISION_ARTIFACT_VERSION);
  assert.equal(artifact.decisionId.startsWith("mpd1_"), true);
  assert.equal(artifact.decisionId.length, 5 + 43);
  assert.equal(artifact.metadata.generator, "mandipilot-v2");
  assert.equal(artifact.metadata.identityVersion, "1");
  assert.equal(artifact.metadata.createdAt, CREATED_AT);
  assert.equal(artifact.request.originMarketId, NASIK);
  assert.equal(artifact.request.commodityId, ONION_RED);
  assert.equal(artifact.request.quantityKg, 10_000);
  assert.deepEqual(artifact.request.destinationMarketIds, [
    LASALGAON,
    SINNER,
  ]);
  assert.equal(artifact.rankedCandidates.length, 2);
  assert.equal(artifact.recommendation.destinationMarketId, SINNER);
  assert.equal(artifact.economicsSummary.moneyUnit, "paise");
  assert.equal(artifact.economicsSummary.netRealizationPaise > 0, true);
  assert.equal(artifact.scenarioAvailability.status, "available_not_attached");
  const parsed = DecisionArtifactSchema.safeParse(artifact);
  assert.equal(parsed.success, true);
});

test("reuses existing schemas and engine versions without new formulas", async () => {
  const artifact = await fixtureArtifact();
  const comparison = await onionComparison();
  assert.deepEqual(artifact.request, comparison.request);
  assert.deepEqual(
    artifact.rankedCandidates.map((candidate) => candidate.route),
    comparison.candidates.map((candidate) => candidate.route),
  );
  assert.deepEqual(artifact.recommendation, comparison.recommendation);
  assert.deepEqual(artifact.provenance, comparison.provenance);
  assert.equal(
    artifact.economicsSummary.calculation.routeEngineVersion,
    "1.4.0",
  );
  assert.equal(
    artifact.economicsSummary.calculation.comparisonEngineVersion,
    "1.0.0",
  );
  assert.equal(
    artifact.economicsSummary.calculation.scenarioEngineVersion,
    "1.0.0",
  );
  assert.equal(
    artifact.economicsSummary.calculation.assumptionRegistryVersion,
    assumptionRegistry.registryVersion,
  );
  assert.equal(
    artifact.economicsSummary.calculation.rounding.routeMonetaryRounding,
    "half_up",
  );
});

test("decodes observation reference without duplicating snapshot records", async () => {
  const artifact = await fixtureArtifact();
  const recommended = artifact.rankedCandidates[0];
  assert.ok(recommended);
  const route = recommended.route;
  assert.equal(
    artifact.recommendation.priceObservationId,
    route.price.observationId,
  );
  assert.equal(route.price.observationId.startsWith("obs-"), true);
  assert.equal(route.price.date, "2026-12-11");
  assert.equal(route.price.grade, "Local");
  assert.equal(route.price.sourceId, "src-ogd-agmarknet-daily-mandi");
  assert.equal(route.commodity.id, ONION_RED);
  assert.equal(route.commodity.unit, "quintal");
});

test("verifies a well-formed artifact", async () => {
  const result = verifyDecisionArtifact(await fixtureArtifact());
  assert.equal(result.passed, true);
  assert.deepEqual(result.failedCheckIds, []);
  assert.deepEqual(
    result.checks.map((check) => check.id),
    [...ARTIFACT_VERIFICATION_CHECK_IDS],
  );
  assert.deepEqual(
    result.checks.map((check) => check.passed),
    ARTIFACT_VERIFICATION_CHECK_IDS.map(() => true),
  );
});

test("Rejects snapshot data that is not yet verified", async () => {
  const comparison = await onionComparison();
  const broken: ComparisonResult = structuredClone(comparison);
  broken.verification.passed = false;
  broken.verification.failedCheckIds = ["candidate_set"];
  broken.verification.checks[0] = {
    id: "candidate_set",
    passed: false,
    failureReason: "injected",
  };
  assert.throws(
    () => createDecisionArtifact({ comparison: broken, createdAt: CREATED_AT }),
    (error: unknown) => {
      assert.ok(error instanceof DecisionArtifactError);
      return true;
    },
  );
});

test("produces the same decision id for identical inputs", async () => {
  const first = await fixtureArtifact();
  const second = await fixtureArtifact();
  assert.equal(first.decisionId, second.decisionId);
  assert.equal(encodeDecisionId(first), encodeDecisionId(second));
});

test("ignores creation metadata in identity", async () => {
  const first = createDecisionArtifact({
    comparison: await onionComparison(),
    createdAt: "2020-01-01T00:00:00.000Z",
  });
  const second = createDecisionArtifact({
    comparison: await onionComparison(),
    createdAt: CREATED_AT,
  });
  assert.equal(first.decisionId, second.decisionId);
  assert.notEqual(first.metadata.createdAt, second.metadata.createdAt);
});

test("different origin market ids produce different decision ids", async () => {
  const a = createDecisionArtifact({
    comparison: await compareRouteDestinations({
      originMarketId: NASIK,
      commodityId: ONION_RED,
      quantityKg: 10_000,
      destinationMarketIds: [LASALGAON, SINNER],
      priceSelection: { field: "modal", grade: "Local" },
    }),
    createdAt: CREATED_AT,
  });
  assert.equal(a.decisionId, a.decisionId);
  // Moving the origin swaps route evidence, so the identity must change.
  const northerly = createDecisionArtifact({
    comparison: await compareRouteDestinations({
      originMarketId: YEOLA,
      commodityId: ONION_RED,
      quantityKg: 10_000,
      destinationMarketIds: [LASALGAON, SINNER],
      priceSelection: { field: "modal", grade: "Local" },
    }),
    createdAt: CREATED_AT,
  });
  assert.notEqual(a.decisionId, northerly.decisionId);
});

test("different quantities produce different decision ids", async () => {
  const base = createDecisionArtifact({
    comparison: await compareRouteDestinations({
      originMarketId: NASIK,
      commodityId: ONION_RED,
      quantityKg: 10_000,
      destinationMarketIds: [LASALGAON, SINNER],
      priceSelection: { field: "modal", grade: "Local" },
    }),
    createdAt: CREATED_AT,
  });
  const lighter = createDecisionArtifact({
    comparison: await compareRouteDestinations({
      originMarketId: NASIK,
      commodityId: ONION_RED,
      quantityKg: 5_000,
      destinationMarketIds: [LASALGAON, SINNER],
      priceSelection: { field: "modal", grade: "Local" },
    }),
    createdAt: CREATED_AT,
  });
  assert.notEqual(base.decisionId, lighter.decisionId);
});

test("different destination market ids produce different decision ids", async () => {
  const a = createDecisionArtifact({
    comparison: await compareRouteDestinations({
      originMarketId: NASIK,
      commodityId: ONION_RED,
      quantityKg: 10_000,
      destinationMarketIds: [LASALGAON, SINNER],
      priceSelection: { field: "modal", grade: "Local" },
    }),
    createdAt: CREATED_AT,
  });
  const b = createDecisionArtifact({
    comparison: await compareRouteDestinations({
      originMarketId: NASIK,
      commodityId: ONION_RED,
      quantityKg: 10_000,
      destinationMarketIds: [LASALGAON, YEOLA],
      priceSelection: { field: "modal", grade: "Local" },
    }),
    createdAt: CREATED_AT,
  });
  assert.notEqual(a.decisionId, b.decisionId);
});

test("different commodity ids produce different decision ids", async () => {
  const a = createDecisionArtifact({
    comparison: await compareRouteDestinations({
      originMarketId: NASIK,
      commodityId: ONION_RED,
      quantityKg: 10_000,
      destinationMarketIds: [LASALGAON, SINNER],
      priceSelection: { field: "modal", grade: "Local" },
    }),
    createdAt: CREATED_AT,
  });
  const gram = await compareRouteDestinations({
    originMarketId: NASIK,
    commodityId: RED_GRAM,
    quantityKg: 10_000,
    destinationMarketIds: [JAMKHED, SOLAPUR],
    priceSelection: { field: "modal", grade: "FAQ" },
  });
  const b = createDecisionArtifact({
    comparison: gram,
    createdAt: CREATED_AT,
  });
  assert.notEqual(a.decisionId, b.decisionId);
});

test("different grade selection produces different decision ids", async () => {
  const faq = createDecisionArtifact({
    comparison: await compareRouteDestinations({
      originMarketId: NASIK,
      commodityId: RED_GRAM,
      quantityKg: 10_000,
      destinationMarketIds: [JAMKHED, KHAMGAON],
      priceSelection: { field: "modal", grade: "FAQ" },
    }),
    createdAt: CREATED_AT,
  });
  const nonFaq = createDecisionArtifact({
    comparison: await compareRouteDestinations({
      originMarketId: NASIK,
      commodityId: RED_GRAM,
      quantityKg: 10_000,
      destinationMarketIds: [JAMKHED, KHAMGAON],
      priceSelection: { field: "modal", grade: "Non-FAQ" },
    }),
    createdAt: CREATED_AT,
  });

  assert.notEqual(faq.decisionId, nonFaq.decisionId);
  assert.equal(faq.decisionId.startsWith("mpd1_"), true);
});

test("different price field produces different decision ids", async () => {
  const modal = createDecisionArtifact({
    comparison: await compareRouteDestinations({
      originMarketId: NASIK,
      commodityId: ONION_RED,
      quantityKg: 10_000,
      destinationMarketIds: [LASALGAON, SINNER],
      priceSelection: { field: "modal" },
    }),
    createdAt: CREATED_AT,
  });
  const min = createDecisionArtifact({
    comparison: await compareRouteDestinations({
      originMarketId: NASIK,
      commodityId: ONION_RED,
      quantityKg: 10_000,
      destinationMarketIds: [LASALGAON, SINNER],
      priceSelection: { field: "min" },
    }),
    createdAt: CREATED_AT,
  });
  assert.notEqual(modal.decisionId, min.decisionId);
});

test("different snapshot references produce different decision ids", async () => {
  const comparison = await onionComparison();
  const artifact = await fixtureArtifact();
  const other = structuredClone(comparison);
  other.provenance.snapshot.sha256 = "f".repeat(64);
  other.provenance.snapshot.capturedAt = "2026-01-01T00:00:00.000Z";
  other.candidates[0].route.price.date = "2026-12-10";
  other.candidates[0].route.price.observationId = "obs-00000000000000000000";

  assert.notEqual(
    encodeDecisionId(core(other, artifact)),
    artifact.decisionId,
  );
});

test("array canonicalization is key-stable and order-stable", async () => {
  const comparison = await onionComparison();
  const artifact = await fixtureArtifact();
  const reorderedRequest = structuredClone(comparison);
  reorderedRequest.request = {
    ...reorderedRequest.request,
    destinationMarketIds: [
      ...reorderedRequest.request.destinationMarketIds,
    ].reverse(),
  };
  // Destination ids describe a set, so order does not affect identity.
  assert.equal(
    encodeDecisionId(core(reorderedRequest, artifact)),
    artifact.decisionId,
  );
  // Ranked candidate order is meaningful and must be preserved.
  const reversedCandidates = structuredClone(comparison);
  reversedCandidates.candidates = [...reversedCandidates.candidates].reverse();
  assert.notEqual(
    encodeDecisionId(core(reversedCandidates, artifact)),
    artifact.decisionId,
  );
  // A reversed candidate order must also fail rank verification.
  const reversedArtifact = DecisionArtifactSchema.parse({
    ...artifact,
    rankedCandidates: [
      ...structuredClone(artifact.rankedCandidates),
    ].reverse(),
  });
  const reversedResult = verifyDecisionArtifact(reversedArtifact);
  assert.equal(reversedResult.passed, false);
  assert.ok(reversedResult.failedCheckIds.includes("ranking_consistency"));
  // Object key insertion order must not change the canonical digest.
  const canonicalA = canonicalizeDecisionIdentity(
    core(comparison, artifact),
  );
  const rekeyed = core(comparison, artifact);
  const shuffledKeys = Object.fromEntries(
    Object.entries(rekeyed).reverse(),
  );
  const canonicalB = canonicalizeDecisionIdentity(shuffledKeys);
  assert.equal(canonicalA, canonicalB);
  assert.equal(
    canonicalA.charCodeAt(0) === 123 || canonicalA.charCodeAt(0) === 91,
    true,
  );
});

test("optional fields normalize to explicit values", async () => {
  const comparison = await onionComparison();
  const explicitOptional = createDecisionArtifact({
    comparison: await compareRouteDestinations({
      ...comparison.request,
      storageDays: undefined,
      applyStorageShrinkage: undefined,
    }),
    createdAt: CREATED_AT,
  });
  const implicitOptional = createDecisionArtifact({
    comparison: await onionComparison(),
    createdAt: CREATED_AT,
  });
  assert.equal(explicitOptional.decisionId, implicitOptional.decisionId);
  const withoutPriceSelection = createDecisionArtifact({
    comparison: await compareRouteDestinations({
      ...comparison.request,
      priceSelection: undefined,
    }),
    createdAt: CREATED_AT,
  });
  assert.notEqual(
    withoutPriceSelection.decisionId,
    implicitOptional.decisionId,
  );
});

test("paise money values stay integers in identity", async () => {
  const artifact = await fixtureArtifact();
  const canonical = canonicalizeDecisionIdentity(artifact);
  assert.match(canonical, /"moneyUnit":"paise"/);
  assert.match(canonical, /"currency":"INR"/);
  assert.match(canonical, /netRealizationPaise":"?[0-9]+/);
  assert.equal(canonical.includes("undefined"), false);
  assert.equal(canonical.includes("NaN"), false);
});

test("decision ids are URL safe and version prefixed", async () => {
  const artifact = await fixtureArtifact();
  const id = artifact.decisionId;
  assert.match(id, /^mpd1_[A-Za-z0-9_-]{43}$/);
  assert.equal(/[^A-Za-z0-9_-]/.test(id), false);
  assert.equal(encodeURIComponent(id), id);
  assert.equal(id.startsWith(DECISION_ID_PREFIX), true);
});

test("decision ids survive encode/decode round trips", async () => {
  const artifact = await fixtureArtifact();
  const decoded = decodeDecisionId(artifact.decisionId);
  assert.equal(decoded.id, artifact.decisionId);
  assert.equal(decoded.version, DECISION_ID_VERSION);
  assert.equal(decoded.algorithm, DECISION_ID_ALGORITHM);
  assert.match(decoded.digestHex, /^[a-f0-9]{64}$/);
  assert.equal(
    decoded.digestHex,
    Buffer.from(decoded.digestBase64Url, "base64url").toString("hex"),
  );
  assert.equal(encodedLength(artifact.decisionId), 48);
});

function encodedLength(value: string): number {
  return value.length;
}

test("decodeDecisionId rejects malformed identifiers", () => {
  assert.throws(
    () => decodeDecisionId("mdp1_" + "A".repeat(43)),
    (error: unknown) => {
      assert.ok(error instanceof DecisionArtifactError);
      assert.equal(error.code, "INVALID_DECISION_ID");
      return true;
    },
  );
  assert.throws(
    () => decodeDecisionId("mpd1_tooShort"),
    (error: unknown) => {
      assert.ok(error instanceof DecisionArtifactError);
      assert.equal(error.code, "INVALID_DECISION_ID");
      return true;
    },
  );
  assert.throws(
    () => decodeDecisionId("mpd1_" + "!".repeat(43)),
    (error: unknown) => {
      assert.ok(error instanceof DecisionArtifactError);
      return true;
    },
  );
  assert.throws(
    () => decodeDecisionId(42 as unknown as string),
    (error: unknown) => {
      assert.ok(error instanceof DecisionArtifactError);
      assert.equal(error.code, "INVALID_DECISION_ID");
      return true;
    },
  );
  const codes = new Set(DECISION_ARTIFACT_ERROR_CODES);
  assert.equal(codes.has("INVALID_DECISION_ID"), true);
  assert.equal(codes.has("INVALID_ARTIFACT"), true);
  assert.equal(codes.has("VERIFICATION_FAILED"), true);
});

test("identity failures report structured errors", () => {
  assert.throws(
    () => encodeDecisionId({ artifactVersion: "1.0.0" }),
    (error: unknown) => {
      assert.ok(error instanceof DecisionArtifactError);
      assert.equal(error.code, "INVALID_ARTIFACT");
      assert.ok(Array.isArray(error.details.issues));
      return true;
    },
  );
});

test("verifies a well-formed artifact fully", async () => {
  const result = verifyDecisionArtifact(await fixtureArtifact());
  assert.equal(result.passed, true);
  assert.deepEqual(result.failedCheckIds, []);
  assert.equal(result.decisionId, (await fixtureArtifact()).decisionId);
  assert.equal(result.checks.length, ARTIFACT_VERIFICATION_CHECK_IDS.length);
  const named = result.checks.reduce<Record<string, boolean>>(
    (acc, check) => {
      acc[check.id] = check.passed;
      return acc;
    },
    {},
  );
  assert.equal(named.decision_id_recomputed, true);
  assert.equal(named.referenced_price_evidence, true);
  assert.equal(named.economics_invariants, true);
  assert.equal(named.evidence_verification, true);
  assert.equal(named.ranking_consistency, true);
});

test("detects tampered decision ids", async () => {
  const artifact = await fixtureArtifact();
  const tampered = cloneArtifact(artifact);
  tampered.decisionId = "mpd1_" + "a".repeat(43);
  const result = verifyDecisionArtifact(tampered);
  assert.equal(result.passed, false);
  assert.ok(result.failedCheckIds.includes("decision_id_recomputed"));
  assert.ok(!result.failedCheckIds.includes("decision_id_format"));
});

test("detects schema violations without repairing", async () => {
  const artifact = await fixtureArtifact();
  const broken = cloneArtifact(artifact);
  delete (broken as unknown as { decisionId?: string }).decisionId;
  const result = verifyDecisionArtifact(broken);
  assert.equal(result.passed, false);
  assert.ok(result.failedCheckIds.includes("artifact_schema"));
  const badCore = { artifactVersion: "1.0.0" };
  const failed = verifyDecisionArtifact(badCore);
  assert.equal(failed.passed, false);
  assert.ok(failed.failedCheckIds.includes("artifact_schema"));
});

test("detects tampered economics", async () => {
  const artifact = await fixtureArtifact();
  const tampered = cloneArtifact(artifact);
  tampered.economicsSummary.netRealizationPaise += 1;
  tampered.economicsSummary.netPerKgPaise += 1;
  const result = verifyDecisionArtifact(tampered);
  assert.equal(result.passed, false);
  assert.ok(result.failedCheckIds.includes("decision_id_recomputed"));
  assert.ok(result.failedCheckIds.includes("economics_summary"));
  assert.ok(result.failedCheckIds.includes("economics_invariants"));
});

test("detects tampered candidate economics", async () => {
  const artifact = await fixtureArtifact();
  const tampered = cloneArtifact(artifact);
  const recommended = tampered.rankedCandidates[0];
  assert.ok(recommended);
  recommended.route.netRealizationPaise -= 1;
  const result = verifyDecisionArtifact(tampered);
  assert.equal(result.passed, false);
  assert.ok(result.failedCheckIds.includes("economics_invariants"));
  assert.ok(result.failedCheckIds.includes("evidence_verification"));
});

test("detects tampered recommendations", async () => {
  const artifact = await fixtureArtifact();
  const tampered = cloneArtifact(artifact);
  tampered.recommendation.netRealizationPaise += 1;
  const result = verifyDecisionArtifact(tampered);
  assert.equal(result.passed, false);
  assert.ok(
    result.failedCheckIds.includes("recommendation_consistent"),
  );
  assert.ok(result.failedCheckIds.includes("decision_id_recomputed"));
});

test("detects recommendations absent from the candidate set", async () => {
  const artifact = await fixtureArtifact();
  const tampered = cloneArtifact(artifact);
  tampered.recommendation.destinationMarketId = YEOLA;
  const result = verifyDecisionArtifact(tampered);
  assert.equal(result.passed, false);
  assert.ok(
    result.failedCheckIds.includes("recommendation_present"),
  );
  assert.ok(
    result.failedCheckIds.includes("recommendation_consistent"),
  );
});

test("detects tampered provenance", async () => {
  const artifact = await fixtureArtifact();
  const tampered = cloneArtifact(artifact);
  tampered.provenance.snapshot.sha256 = "0".repeat(64);
  const result = verifyDecisionArtifact(tampered);
  assert.equal(result.passed, false);
  assert.ok(result.failedCheckIds.includes("decision_id_recomputed"));
  assert.ok(result.failedCheckIds.includes("provenance_references"));
  assert.ok(result.failedCheckIds.includes("snapshot_provenance"));
});

test("detects tampered scenario availability", async () => {
  const artifact = await fixtureArtifact();
  const tampered = cloneArtifact(artifact);
  tampered.scenarioAvailability.status = "unavailable" as never;
  const result = verifyDecisionArtifact(tampered);
  assert.equal(result.passed, false);
  assert.ok(result.failedCheckIds.includes("artifact_schema"));
});

test("detects result that is not yet verified", async () => {
  const artifact = await fixtureArtifact();
  const tampered = cloneArtifact(artifact);
  tampered.verification.passed = false;
  tampered.verification.failedCheckIds = ["candidate_set"];
  const result = verifyDecisionArtifact(tampered);
  assert.equal(result.passed, false);
  assert.ok(
    result.failedCheckIds.includes("evidence_verification_consistent"),
  );
});

test("rejects invalid referenced observations", async () => {
  const artifact = await fixtureArtifact();
  const tampered = cloneArtifact(artifact);
  const recommended = tampered.rankedCandidates[0];
  assert.ok(recommended);
  recommended.route.price.observationId = "obs-00000000000000000000";
  const result = verifyDecisionArtifact(tampered);
  assert.equal(result.passed, false);
  assert.ok(result.failedCheckIds.includes("referenced_price_evidence"));
});

test("rejects observations with mismatched snapshot facts", async () => {
  const artifact = await fixtureArtifact();
  const tampered = cloneArtifact(artifact);
  const recommended = tampered.rankedCandidates[0];
  assert.ok(recommended);
  recommended.route.price.paisePerQtl += 1;
  const result = verifyDecisionArtifact(tampered);
  assert.equal(result.passed, false);
  assert.ok(result.failedCheckIds.includes("referenced_price_evidence"));
  assert.ok(result.failedCheckIds.includes("economics_invariants"));
});

test("rejects unknown referenced markets and commodities", async () => {
  const artifact = await fixtureArtifact();
  const unknownMarket = cloneArtifact(artifact);
  const tamperedOrigin = unknownMarket.rankedCandidates[0].route.origin;
  assert.equal("originKind" in tamperedOrigin, false);
  if ("originKind" in tamperedOrigin) {
    assert.fail("fixture origin must be a market origin");
  }
  tamperedOrigin.id = "mkt-not-real";
  const marketResult = verifyDecisionArtifact(unknownMarket);
  assert.equal(marketResult.passed, false);
  assert.ok(marketResult.failedCheckIds.includes("referenced_markets"));
  const unknownCommodity = cloneArtifact(artifact);
  unknownCommodity.rankedCandidates[0].route.commodity.id =
    "cmd-not-real";
  const commodityResult = verifyDecisionArtifact(unknownCommodity);
  assert.equal(commodityResult.passed, false);
  assert.ok(
    commodityResult.failedCheckIds.includes("referenced_commodity"),
  );
});

test("rejects unreconciled request quantities", async () => {
  const artifact = await fixtureArtifact();
  const tampered = cloneArtifact(artifact);
  tampered.request.quantityKg = 999;
  tampered.economicsSummary.requestedKg = 999;
  const result = verifyDecisionArtifact(tampered);
  assert.equal(result.passed, false);
  assert.ok(result.failedCheckIds.includes("request_reconciled"));
});

test("never repairs invalid artifacts", async () => {
  const artifact = await fixtureArtifact();
  const tampered = cloneArtifact(artifact);
  tampered.recommendation.netRealizationPaise += 123;
  const before = structuredClone(tampered);
  const result = verifyDecisionArtifact(tampered);
  assert.equal(result.passed, false);
  assert.deepEqual(tampered, before);
  assert.equal(
    tampered.recommendation.netRealizationPaise,
    artifact.recommendation.netRealizationPaise + 123,
  );
});

test("repeated artifact creation is deterministic", async () => {
  const first = await fixtureArtifact();
  const second = await fixtureArtifact();
  assert.equal(first.decisionId, second.decisionId);
  assert.deepEqual(first, second);
  assert.deepEqual(
    verifyDecisionArtifact(first).failedCheckIds,
    verifyDecisionArtifact(second).failedCheckIds,
  );
});

test("canonical identity is stable across repeated calls", async () => {
  const artifact = await fixtureArtifact();
  assert.equal(
    canonicalizeDecisionIdentity(artifact),
    canonicalizeDecisionIdentity(artifact),
  );
  assert.equal(encodeDecisionId(artifact), encodeDecisionId(artifact));
  assert.equal(
    encodeDecisionId(artifact),
    encodeDecisionId(stripEnvelope(artifact)),
  );
});

function stripEnvelope(artifact: DecisionArtifact) {
  const { decisionId, metadata, ...rest } = artifact;
  void decisionId;
  void metadata;
  return rest;
}

test("preserves observed price distinctions and derived versions", async () => {
  const artifact = await fixtureArtifact();
  const comparison = await onionComparison();
  for (const candidate of artifact.rankedCandidates) {
    assert.equal(candidate.route.price.observationId.length > 0, true);
    assert.match(candidate.route.price.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(candidate.route.price.grade, "Local");
    assert.equal(
      candidate.route.price.sourceId,
      "src-ogd-agmarknet-daily-mandi",
    );
    assert.equal(
      candidate.route.assumptions.registryVersion,
      assumptionRegistry.registryVersion,
    );
    for (const used of candidate.route.assumptions.used) {
      assert.equal(used.id.length > 0, true);
      assert.match(used.version, /^\d+\.\d+\.\d+$/);
    }
  }
  // Scenario availability metadata records engine version, not numeric authority.
  assert.equal(
    artifact.scenarioAvailability.engineVersion,
    comparison.engineVersion,
  );
  assert.deepEqual(
    artifact.scenarioAvailability.supportedOverrides,
    [...SCENARIO_SUPPORTED_OVERRIDES],
  );
  assert.equal(
    artifact.scenarioAvailability.status,
    SCENARIO_AVAILABILITY_STATUS,
  );
});

test("scenario metadata is structural only", async () => {
  const artifact = await fixtureArtifact();
  const candidate = artifact.rankedCandidates.find(
    (item) =>
      item.route.destination.id === artifact.recommendation.destinationMarketId,
  );
  assert.ok(candidate);
  assert.equal(
    artifact.economicsSummary.netRealizationPaise,
    candidate.route.netRealizationPaise,
  );
  assert.equal(
    artifact.economicsSummary.grossSaleValuePaise,
    candidate.route.grossSaleValuePaise,
  );
});

test("artifact carries candidate count bounds and ranks", async () => {
  const artifact = await fixtureArtifact();
  assert.equal(artifact.economicsSummary.candidateCount, 2);
  assert.deepEqual(
    artifact.rankedCandidates.map((candidate) => candidate.rank),
    [1, 2],
  );
  assert.equal(artifact.recommendation.rank, 1);
  assert.equal(
    artifact.recommendation.destinationMarketName,
    artifact.rankedCandidates[0]?.route.destination.name,
  );
});

test("economics summary uses exact paise and labelled units", async () => {
  const artifact = await fixtureArtifact();
  const recommended = artifact.rankedCandidates[0];
  assert.ok(recommended);
  const route = recommended.route;
  assert.equal(
    artifact.economicsSummary.netPerKgPaise,
    route.netPerKg.roundedPaise,
  );
  assert.equal(
    artifact.economicsSummary.netPerQuintalPaise,
    route.netPerQuintal.roundedPaise,
  );
  assert.equal(
    artifact.economicsSummary.netPerTonnePaise,
    route.netPerTonne.roundedPaise,
  );
  assert.equal(artifact.economicsSummary.currency, "INR");
  assert.equal(artifact.economicsSummary.moneyUnit, "paise");
});

test("supports the Lasalgaon Onion/Red fixture values", async () => {
  const artifact = await fixtureArtifact();
  const comparison = await onionComparison();
  const lasalgaon = comparison.candidates.find(
    (candidate) => candidate.route.destination.id === LASALGAON,
  );
  assert.ok(lasalgaon);
  // Sinner out-realizes Lasalgaon, so the artifact keeps Lasalgaon as a
  // ranked candidate while the recommendation points at Sinner.
  assert.equal(
    artifact.recommendation.destinationMarketId,
    comparison.candidates[0]?.route.destination.id,
  );
  const rankedLasalgaon = artifact.rankedCandidates.find(
    (candidate) => candidate.route.destination.id === LASALGAON,
  );
  assert.ok(rankedLasalgaon);
  assert.equal(rankedLasalgaon.rank, lasalgaon.rank);
  assert.equal(
    rankedLasalgaon.route.price.observationId,
    lasalgaon.route.price.observationId,
  );
  // Canonical Lasalgaon Onion/Red modal observation from the snapshot.
  assert.equal("obs-88d5c279ce92d2d330e8", lasalgaon.route.price.observationId);
  assert.equal(lasalgaon.route.price.paisePerQtl, 210_000);
  assert.equal(lasalgaon.route.price.grade, "Local");
  assert.equal(lasalgaon.route.price.date, "2026-12-11");
  assert.equal(
    artifact.economicsSummary.netRealizationPaise,
    comparison.candidates[0]?.route.netRealizationPaise,
  );
});