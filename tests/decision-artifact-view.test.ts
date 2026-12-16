import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { POST as postCompare } from "../app/api/compare/route.ts";
import { CompareResponseSchema } from "../app/api/compare/route.ts";
import {
  type DecisionArtifact,
  encodeDecisionId,
  verifyDecisionArtifact,
} from "../lib/decision/artifact.ts";
import {
  COMPARISON_OBJECTIVE,
  COMPARISON_TIE_BREAKER_POLICY,
} from "../lib/economics/compare.ts";
import {
  formatPaiseAsRupees,
  formatPaisePerKgAsRupees,
} from "../lib/format-money.ts";
import { getAssumption } from "../lib/economics/assumptions.ts";
import { bundledMarketRepository } from "../lib/market/repository.ts";
import { maharashtraRepository } from "../lib/market/maharashtra.ts";
const marketRepository = maharashtraRepository(bundledMarketRepository);
import {
  DECISION_ARTIFACT_STORAGE_KEY,
  type DecisionArtifactStorage,
  readDecisionArtifactById,
  saveDecisionArtifact,
} from "../components/decision/artifact-storage.ts";
import { verifyStoredDecisionArtifact } from "../components/decision/verify-artifact-action.ts";

const NASIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const LASALGAON = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const SINNER = "mkt-maharashtra-nashik-apmc-sinner-baea073944";
const ONION_RED = "cmd-onion-red-4d86651905";
const GOLDEN_DATE = "2026-12-11";
const SUPERVISION_ID = "supervision-cost-maharashtra-apmc";
const FREIGHT_ID = "road-freight-national-benchmark";

function stripComments(source: string): string {
  return source
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const ROUTE_TABLE_SOURCE = stripComments(
  readFileSync(
    new URL("../components/decision/route-comparison.tsx", import.meta.url),
    "utf8",
  ),
);
const REPORT_SOURCE = stripComments(
  readFileSync(
    new URL("../components/decision/decision-report.tsx", import.meta.url),
    "utf8",
  ),
);
const PAGE_SOURCE = stripComments(
  readFileSync(
    new URL("../app/decision/[id]/page.tsx", import.meta.url),
    "utf8",
  ),
);
const STORAGE_SOURCE = stripComments(
  readFileSync(
    new URL("../components/decision/artifact-storage.ts", import.meta.url),
    "utf8",
  ),
);
const ACTION_SOURCE = stripComments(
  readFileSync(
    new URL("../components/decision/verify-artifact-action.ts", import.meta.url),
    "utf8",
  ),
);
const COMPARE_BAR_SOURCE = stripComments(
  readFileSync(
    new URL("../components/markets/compare-bar.tsx", import.meta.url),
    "utf8",
  ),
);
const COST_SOURCE = stripComments(
  readFileSync(
    new URL("../components/decision/cost-composition.tsx", import.meta.url),
    "utf8",
  ),
);

function createFakeStorage(initial?: string): DecisionArtifactStorage {
  const values = new Map<string, string>();
  if (initial !== undefined) {
    values.set(DECISION_ARTIFACT_STORAGE_KEY, initial);
  }

  return {
    getItem: (key) => (values.has(key) ? (values.get(key) as string) : null),
    setItem: (key, value) => {
      values.set(key, String(value));
    },
    removeItem: (key) => {
      values.delete(key);
    },
  };
}

function cloneArtifact(artifact: DecisionArtifact): DecisionArtifact {
  return structuredClone(artifact);
}

async function apiArtifact(): Promise<DecisionArtifact> {
  const request = new Request("http://localhost/api/compare", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      originMarketId: NASIK,
      commodityId: ONION_RED,
      quantityKg: 10_000,
      quantityUnit: "kg",
      destinationMarketIds: [LASALGAON, SINNER],
      priceSelection: { field: "modal", grade: "Local" },
    }),
  });
  const response = await postCompare(request);
  const raw = await response.text();
  assert.equal(response.status, 200, raw);
  const parsed = CompareResponseSchema.parse(JSON.parse(raw));
  return parsed.decisionArtifact;
}

async function resolve(
  artifact: unknown,
  requestedId: string,
): ReturnType<typeof verifyStoredDecisionArtifact> {
  return verifyStoredDecisionArtifact({ requestedId, artifact });
}

// ---------------------------------------------------------------------------
// Golden path
// ---------------------------------------------------------------------------

test("cross layer golden path from compare API to verified page state", async () => {
  const artifact = await apiArtifact();
  const storage = createFakeStorage();

  saveDecisionArtifact(artifact, storage);
  const stored = readDecisionArtifactById(artifact.decisionId, storage);
  assert.equal(stored.status, "stored");

  const outcome = await resolve(stored.artifact, artifact.decisionId);
  assert.equal(outcome.status, "verified");
  if (outcome.status === "verified") {
    assert.deepEqual(outcome.artifact, artifact);
    assert.equal(outcome.artifact.decisionId, artifact.decisionId);
  }

  assert.equal(
    artifact.decisionId,
    encodeDecisionId(artifact),
    "decision id must equal the recomputed canonical identity",
  );
});

test("verified artifact passes the controller boundary", async () => {
  const artifact = await apiArtifact();
  const outcome = await resolve(artifact, artifact.decisionId);

  assert.equal(outcome.status, "verified");
  assert.equal(verifyDecisionArtifact(artifact).passed, true);
  assert.equal(Boolean(outcome.status === "verified"), true);
});

// ---------------------------------------------------------------------------
// Identity and tampering
// ---------------------------------------------------------------------------

test("URL decision ID matches the artifact decisionId", async () => {
  const artifact = await apiArtifact();
  const outcome = await resolve(artifact, artifact.decisionId);
  assert.equal(outcome.status, "verified");

  const mismatch = await resolve(artifact, "mpd1_" + "a".repeat(43));
  assert.equal(mismatch.status, "rejected");
  assert.ok(mismatch.failedCheckIds.includes("decision_id_url_mismatch"));
});

test("decision ID recomputation succeeds for the golden artifact", async () => {
  const artifact = await apiArtifact();
  assert.match(artifact.decisionId, /^mpd1_[A-Za-z0-9_-]{43}$/);
  assert.equal(artifact.decisionId, encodeDecisionId(artifact));
});

test("tampered decision ID is rejected", async () => {
  const artifact = await apiArtifact();
  const tampered = cloneArtifact(artifact);
  tampered.decisionId = "mpd1_" + "b".repeat(43);

  const outcome = await resolve(tampered, tampered.decisionId);
  assert.equal(outcome.status, "rejected");
  assert.ok(outcome.failedCheckIds.includes("decision_id_recomputed"));
});

test("tampered recommendation is rejected", async () => {
  const artifact = await apiArtifact();
  const tampered = cloneArtifact(artifact);
  tampered.recommendation.destinationMarketName = "Tampered destination";
  tampered.recommendation.netRealizationPaise += 1;

  const outcome = await resolve(tampered, artifact.decisionId);
  assert.equal(outcome.status, "rejected");
  assert.ok(
    outcome.failedCheckIds.some((id) =>
      ["decision_id_recomputed", "recommendation_consistent"].includes(id),
    ),
  );
});

test("tampered economics are rejected", async () => {
  const artifact = await apiArtifact();
  const tampered = cloneArtifact(artifact);
  tampered.economicsSummary.netRealizationPaise += 1;

  const outcome = await resolve(tampered, artifact.decisionId);
  assert.equal(outcome.status, "rejected");
  assert.ok(
    outcome.failedCheckIds.some((id) =>
      [
        "decision_id_recomputed",
        "economics_summary",
        "economics_invariants",
      ].includes(id),
    ),
  );
});

test("tampered provenance is rejected", async () => {
  const artifact = await apiArtifact();
  const tampered = cloneArtifact(artifact);
  tampered.provenance.snapshot.sourceDataset = "Tampered dataset";

  const outcome = await resolve(tampered, artifact.decisionId);
  assert.equal(outcome.status, "rejected");
  assert.ok(
    outcome.failedCheckIds.some((id) =>
      ["decision_id_recomputed", "provenance_references", "snapshot_provenance"].includes(id),
    ),
  );
});

test("invalid artifact produces no recommendation", async () => {
  const invalid = { decisionId: "not-a-decision-id" };
  const outcome = await resolve(invalid, "not-a-decision-id");
  assert.equal(outcome.status, "rejected");
  assert.equal("artifact" in outcome, false);
});

// ---------------------------------------------------------------------------
// Storage states
// ---------------------------------------------------------------------------

test("missing artifact state is explicit", () => {
  const storage = createFakeStorage();
  const stored = readDecisionArtifactById("missing", storage);
  assert.equal(stored.status, "not_found");
});

test("malformed localStorage returns an invalid state", () => {
  const storage = createFakeStorage("{not json");
  const stored = readDecisionArtifactById("missing", storage);
  assert.equal(stored.status, "invalid");
});

test("invalid localStorage data cannot bypass verification", async () => {
  const storage = createFakeStorage(
    JSON.stringify({
      version: 1,
      artifacts: {
        junk: { decisionId: "not-a-decision-id", artifactVersion: "1.0.0" },
      },
    }),
  );
  const stored = readDecisionArtifactById("junk", storage);
  assert.equal(stored.status, "stored");

  const outcome = await resolve(stored.artifact, "not-a-decision-id");
  assert.equal(outcome.status, "rejected");
  assert.equal("artifact" in outcome, false);
  assert.equal(verifyDecisionArtifact(stored.artifact).passed, false);
});
// ---------------------------------------------------------------------------
// Artifact-shaped rendering invariants
// ---------------------------------------------------------------------------

test("candidate count and order match the artifact exactly", async () => {
  const artifact = await apiArtifact();

  assert.equal(artifact.economicsSummary.candidateCount, artifact.rankedCandidates.length);
  assert.deepEqual(
    artifact.rankedCandidates.map((candidate) => candidate.route.destination.id),
    artifact.rankedCandidates.map((candidate) => candidate.rank).map(
      (rank) =>
        artifact.rankedCandidates.find((candidate) => candidate.rank === rank)?.route
          .destination.id,
    ),
  );
  assert.deepEqual(
    artifact.rankedCandidates.map((candidate) => candidate.rank),
    artifact.rankedCandidates.map((_, index) => index + 1),
  );
});

test("rank 1 matches the artifact recommendation", async () => {
  const artifact = await apiArtifact();
  const top = artifact.rankedCandidates.find((candidate) => candidate.rank === 1);

  assert.ok(top);
  assert.equal(
    top.route.destination.id,
    artifact.recommendation.destinationMarketId,
  );
  assert.equal(
    top.route.netRealizationPaise,
    artifact.recommendation.netRealizationPaise,
  );
});

test("observed prices and evidence come from the artifact snapshot data", async () => {
  const artifact = await apiArtifact();

  for (const candidate of artifact.rankedCandidates) {
    const route = candidate.route;
    const observations = marketRepository.getPriceObservations({
      marketId: route.destination.id,
      commodityId: route.commodity.id,
      date: route.price.date,
      grade: route.price.grade,
    });
    const observation = observations.find(
      (item) => item.id === route.price.observationId,
    );

    assert.ok(observation);
    const fieldKey =
      route.price.field === "min"
        ? "minPaisePerQtl"
        : route.price.field === "max"
          ? "maxPaisePerQtl"
          : "modalPaisePerQtl";
    assert.equal(observation[fieldKey], route.price.paisePerQtl);
    assert.equal(observation.sourceId, route.price.sourceId);
  }
});

test("monetary display uses paise to rupees conversion and not raw paise", async () => {
  const artifact = await apiArtifact();
  const pricePaise = artifact.rankedCandidates[0]?.route.price.paisePerQtl;
  const netPaise = artifact.rankedCandidates[0]?.route.netRealizationPaise;
  const perKgPaise = artifact.rankedCandidates[0]?.route.netPerKg.roundedPaise;

  assert.ok(pricePaise !== undefined);
  assert.ok(netPaise !== undefined);
  assert.ok(perKgPaise !== undefined);

  if (pricePaise !== undefined) {
    assert.equal(Number.isInteger(pricePaise), true);
    assert.equal(
      formatPaiseAsRupees(pricePaise) === String(pricePaise),
      false,
      "paise must not be displayed as rupees",
    );
  }
  if (perKgPaise !== undefined) {
    assert.equal(
      formatPaisePerKgAsRupees(perKgPaise) === String(perKgPaise),
      false,
    );
  }

  assert.equal(
    ROUTE_TABLE_SOURCE.includes("{route.price.paisePerQtl}"),
    false,
    "raw paise must not be rendered directly",
  );
  assert.equal(
    ROUTE_TABLE_SOURCE.includes("{route.netRealizationPaise}"),
    false,
    "raw paise must not be rendered directly",
  );
  assert.match(ROUTE_TABLE_SOURCE, /formatPaiseAsRupees\(route\.price\.paisePerQtl\)/);
  assert.match(ROUTE_TABLE_SOURCE, /\/quintal/);
  assert.match(ROUTE_TABLE_SOURCE, /\/kg/);
});

test("evidence grade and reasons are read from the artifact", async () => {
  const artifact = await apiArtifact();

  for (const candidate of artifact.rankedCandidates) {
    assert.ok(["high", "medium", "low"].includes(candidate.evidence.level));
  }
  for (const reason of artifact.evidence.reasons) {
    assert.ok(reason.detail.length > 0);
  }
  assert.match(REPORT_SOURCE, /artifact\.evidence\.level/);
  assert.match(REPORT_SOURCE, /artifact\.evidence\.reasons/);
});

test("candidate scope objective and tie breaker policy are displayed from the resolved artifact context", async () => {
  const artifact = await apiArtifact();
  const outcome = await resolve(artifact, artifact.decisionId);
  assert.equal(outcome.status, "verified");
  if (outcome.status !== "verified") {
    return;
  }

  assert.equal(outcome.artifact.objective, COMPARISON_OBJECTIVE);
  assert.deepEqual(
    outcome.artifact.tieBreakerPolicy,
    [...COMPARISON_TIE_BREAKER_POLICY],
  );
  assert.equal(
    artifact.economicsSummary.candidateCount,
    artifact.rankedCandidates.length,
  );
  assert.equal(
    artifact.request.destinationMarketIds.length,
    artifact.rankedCandidates.length,
  );

  assert.match(REPORT_SOURCE, /artifact\.economicsSummary\.candidateCount/);
  assert.match(REPORT_SOURCE, /artifact\.request\.destinationMarketIds\.length/);
  assert.match(REPORT_SOURCE, /artifact\.recommendation\.selectionBasis/);
  assert.match(REPORT_SOURCE, /artifact\.objective/);
  assert.match(REPORT_SOURCE, /artifact\.tieBreakerPolicy/);
});

test("assumption scope is read from the artifact", async () => {
  const artifact = await apiArtifact();
  const used = artifact.rankedCandidates[0]?.route.assumptions.used ?? [];

  assert.ok(used.length > 0);
  assert.match(REPORT_SOURCE, /route\.assumptions\.used/);
  assert.match(REPORT_SOURCE, /assumption\.appliesTo/);

  const freight = used.find((assumption) => assumption.id === FREIGHT_ID);
  assert.ok(freight);
  assert.match(REPORT_SOURCE, /freightAssumption\.appliesTo/);
});

test("supervision model rate and statutory ceiling are separated correctly", async () => {
  const artifact = await apiArtifact();
  const used = artifact.rankedCandidates[0]?.route.assumptions.used ?? [];
  const supervision = used.find((assumption) => assumption.id === SUPERVISION_ID);
  assert.ok(supervision);

  const registryAssumption = getAssumption(SUPERVISION_ID);
  assert.equal(registryAssumption.value, 5);
  assert.equal(registryAssumption.range?.max, 10);
  assert.equal(registryAssumption.farmerNetEffect, "no_deduction");

  assert.match(REPORT_SOURCE, /bps model rate applied/);
  assert.match(REPORT_SOURCE, /bps statutory ceiling disclosed/);
  assert.match(REPORT_SOURCE, /supervisionAssumption\.value/);
  assert.match(REPORT_SOURCE, /supervisionAssumption\.range\?\.max/);
  assert.equal(REPORT_SOURCE.includes("5 bps statutory ceiling"), false);
});

test("buyer borne charges are excluded from seller net", async () => {
  const artifact = await apiArtifact();
  const recommended = artifact.rankedCandidates.find(
    (candidate) =>
      candidate.route.destination.id === artifact.recommendation.destinationMarketId,
  );
  assert.ok(recommended);

  const buyerLines = recommended.route.costLines.filter(
    (line) => !line.deductedFromSellerNet,
  );
  assert.ok(buyerLines.length > 0);
  for (const line of buyerLines) {
    assert.equal(line.deductedFromSellerNet, false);
  }

  assert.match(REPORT_SOURCE, /CostComposition/);
  assert.doesNotMatch(COST_SOURCE, /Buyer borne costs|totalBuyerBorneCostPaise/);
  assert.equal(recommended.route.netRealizationPaise, recommended.route.grossSaleValuePaise - recommended.route.totalSellerBorneCostPaise);
});

test("snapshot SHA and provenance match the validated snapshot", async () => {
  const artifact = await apiArtifact();
  const metadata = marketRepository.getSnapshotMetadata();

  assert.equal(artifact.provenance.snapshot.sha256, metadata.sha256);
  assert.equal(
    artifact.provenance.snapshot.sha256,
    marketRepository.getSnapshotMetadata().sha256,
  );
  assert.match(REPORT_SOURCE, /artifact\.provenance\.snapshot/);
  assert.match(REPORT_SOURCE, /snapshot\.sha256/);
});

test("observation IDs source IDs and assumption versions are preserved", async () => {
  const artifact = await apiArtifact();
  const observationIds = new Set(
    artifact.rankedCandidates.map((candidate) => candidate.route.price.observationId),
  );
  const sourceIds = new Set(
    artifact.rankedCandidates.map((candidate) => candidate.route.price.sourceId),
  );
  const assumptionIds = new Set(
    artifact.rankedCandidates.flatMap((candidate) =>
      candidate.route.assumptions.used.map((assumption) => `${assumption.id}@${assumption.version}`),
    ),
  );

  assert.equal(observationIds.size, artifact.rankedCandidates.length);
  assert.equal(sourceIds.size, 1);
  assert.ok(assumptionIds.size > 0);

  assert.match(REPORT_SOURCE, /route\.price\.observationId/);
  assert.match(REPORT_SOURCE, /route\.price\.sourceId/);
  assert.match(REPORT_SOURCE, /assumption\.id/);
  assert.match(REPORT_SOURCE, /assumption\.version/);
});

test("deterministic repeated verification and rendering state", async () => {
  const artifact = await apiArtifact();
  const first = await resolve(artifact, artifact.decisionId);
  const second = await resolve(artifact, artifact.decisionId);
  assert.equal(JSON.stringify(first), JSON.stringify(second));
});

// ---------------------------------------------------------------------------
// Renderer security boundaries
// ---------------------------------------------------------------------------

test("no hardcoded market price date or decision identity", () => {
  for (const [name, source] of [
    ["route", ROUTE_TABLE_SOURCE],
    ["report", REPORT_SOURCE],
    ["page", PAGE_SOURCE],
    ["storage", STORAGE_SOURCE],
    ["action", ACTION_SOURCE],
  ] as const) {
    assert.equal(source.includes(GOLDEN_DATE), false, `${name} date`);
    assert.equal(
      /mkt-[a-z]+-[a-z0-9-]{10,}/.test(source),
      false,
      `${name} market id`,
    );
    assert.equal(
      /cmd-[a-z]+-[a-z-]{4,}/.test(source),
      false,
      `${name} commodity id`,
    );
    assert.equal(
      /mpd1_[A-Za-z0-9_-]{5,}/.test(source),
      false,
      `${name} decision id`,
    );
    assert.equal(
      /225_?000|210_?000|21_?413_?265|19_?896_?497/.test(source),
      false,
      `${name} price`,
    );
  }
});

test("no filesystem access and no external rendering fetch", () => {
  for (const [name, source] of [
    ["route", ROUTE_TABLE_SOURCE],
    ["report", REPORT_SOURCE],
    ["page", PAGE_SOURCE],
    ["storage", STORAGE_SOURCE],
    ["action", ACTION_SOURCE],
  ] as const) {
    assert.equal(/readFileSync|node:fs/.test(source), false, `${name} fs`);
    assert.equal(source.includes("fetch("), false, `${name} fetch`);
  }

  // The compare bar still has exactly one compare POST, and now persists the
  // returned artifact through the one local storage adapter.
  assert.equal(
    (COMPARE_BAR_SOURCE.match(/fetch\(/g) ?? []).length,
    1,
    "one compare fetch",
  );
  assert.equal(COMPARE_BAR_SOURCE.includes("/api/compare"), true);
  assert.equal(
    COMPARE_BAR_SOURCE.includes("saveDecisionArtifact"),
    true,
  );
});

test("route table has semantic accessible structure", () => {
  assert.match(ROUTE_TABLE_SOURCE, /<table/);
  assert.match(ROUTE_TABLE_SOURCE, /<caption/);
  assert.match(ROUTE_TABLE_SOURCE, /<thead/);
  assert.match(ROUTE_TABLE_SOURCE, /<tbody/);
  assert.match(ROUTE_TABLE_SOURCE, /scope="col"/);
  assert.match(ROUTE_TABLE_SOURCE, /aria-current=\{recommended \? "true" : undefined\}/);
  assert.match(ROUTE_TABLE_SOURCE, /overflow-x-auto/);
  assert.match(ROUTE_TABLE_SOURCE, /min-w-\[980px\]/);
  assert.match(ROUTE_TABLE_SOURCE, /Observed:/);
  assert.match(ROUTE_TABLE_SOURCE, /Derived:/);
});

test("page reports loading not found and invalid states", () => {
  assert.match(PAGE_SOURCE, /DecisionReport/);
  assert.match(REPORT_SOURCE, /Decision artifact not found/);
  assert.match(REPORT_SOURCE, /Decision artifact verification failed/);
  assert.match(REPORT_SOURCE, /role="alert"/);
  assert.match(REPORT_SOURCE, /role="status"/);
  assert.match(REPORT_SOURCE, /Copy decision artifact id/);
});

test("UI cannot recompute candidate order", () => {
  for (const [name, source] of [
    ["route", ROUTE_TABLE_SOURCE],
    ["report", REPORT_SOURCE],
    ["page", PAGE_SOURCE],
  ] as const) {
    assert.equal(
      /compareRankingFacts|rankingFacts|compareRouteDestinations/.test(source),
      false,
      `${name} must not rank`,
    );
    assert.equal(
      /rankedCandidates\.sort|rankedCandidates\s*\.sort/.test(source),
      false,
      `${name} must not reorder candidates`,
    );
  }
});

test("UI cannot recompute economics", () => {
  for (const [name, source] of [
    ["route", ROUTE_TABLE_SOURCE],
    ["report", REPORT_SOURCE],
    ["page", PAGE_SOURCE],
  ] as const) {
    assert.equal(
      /calculateRouteEconomics|calculateScenario|createDecisionArtifact|encodeDecisionId/.test(
        source,
      ),
      false,
      `${name} must not construct decisions`,
    );
    assert.equal(
      /netRealizationPaise\s*-|netRealizationPaise\s*\+/.test(source),
      false,
      `${name} must not recompute net`,
    );
  }
});

test("decision ID is displayed and copied but never regenerated", () => {
  assert.match(REPORT_SOURCE, /Decision artifact ID/);
  assert.match(REPORT_SOURCE, /artifact\.decisionId/);
  assert.match(REPORT_SOURCE, /navigator\.clipboard\.writeText/);
  for (const [name, source] of [
    ["report", REPORT_SOURCE],
    ["page", PAGE_SOURCE],
  ] as const) {
    assert.equal(
      /createDecisionArtifact|encodeDecisionId|crypto\.subtle|createHash/.test(source),
      false,
      `${name} must not generate a new decision id`,
    );
  }
});