"use server";

import { ensureRuntimeRepository } from "../../lib/market/runtime-repository.ts";
import { repositoryForArtifact } from "../../lib/market/artifact-repository.ts";
import { withEconomicsContext } from "../../lib/economics/context.ts";

import {
  DecisionArtifactSchema,
  verifyDecisionArtifact,
} from "../../lib/decision/artifact.ts";
import { ScenarioResponseSchema } from "../../app/api/scenario/route.ts";
import type { ScenarioResponse } from "../../app/api/scenario/route.ts";

export type VerifyScenarioResponseInput = {
  response: unknown;
  baselineArtifact: unknown;
};

export type VerifiedScenarioOutcome =
  | {
      status: "verified";
      result: ScenarioResponse;
    }
  | {
      status: "rejected";
      reason: string;
      failedCheckIds: readonly string[];
    };

function rejected(
  reason: string,
  failedCheckIds: readonly string[],
): VerifiedScenarioOutcome {
  return {
    status: "rejected",
    reason,
    failedCheckIds,
  };
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * Boundary for scenario responses. A 200 response is untrusted until it parses
 * through the existing scenario response schema, preserves the submitted
 * baseline artifact, and carries scenario and baseline verification checks.
 */
export async function verifyScenarioResponse(
  input: VerifyScenarioResponseInput,
): Promise<VerifiedScenarioOutcome> {
  if (
    typeof input !== "object" ||
    input === null ||
    typeof input.baselineArtifact !== "object" ||
    input.baselineArtifact === null
  ) {
    return rejected("Scenario baseline artifact is missing", [
      "baseline_artifact_schema",
    ]);
  }

  const baselineParse = DecisionArtifactSchema.safeParse(
    input.baselineArtifact,
  );
  if (!baselineParse.success) {
    return rejected(
      "Scenario baseline artifact failed schema validation",
      ["baseline_artifact_schema"],
    );
  }

  const baseline = baselineParse.data;
  const active = await ensureRuntimeRepository();
  const repository = await repositoryForArtifact(baseline, active);
  if (repository === null) return rejected("The snapshot needed to verify this decision is unavailable", ["snapshot_unavailable"]);
  const baselineVerification = withEconomicsContext(repository, () => verifyDecisionArtifact(baseline));
  if (!baselineVerification.passed) {
    return rejected(
      "Scenario baseline artifact failed artifact verification",
      baselineVerification.failedCheckIds,
    );
  }

  const responseParse = ScenarioResponseSchema.safeParse(input.response);
  if (!responseParse.success) {
    return rejected(
      "Scenario response failed schema validation",
      ["scenario_schema"],
    );
  }

  const result = responseParse.data;
  if (result.baseline.decisionId !== baseline.decisionId) {
    return rejected(
      "Scenario response baseline decision id does not match the verified artifact",
      ["baseline_artifact_verified"],
    );
  }

  if (result.inputs.baseline.decisionId !== baseline.decisionId) {
    return rejected(
      "Scenario response inputs do not preserve the verified decision id",
      ["baseline_artifact_verified"],
    );
  }

  if (!result.baselineVerification.passed) {
    return rejected(
      "Scenario response reports failed baseline verification",
      result.baselineVerification.failedCheckIds,
    );
  }

  if (!result.verification.passed) {
    return rejected(
      "Scenario response reports failed scenario verification",
      result.verification.failedCheckIds,
    );
  }

  const recommended = baseline.rankedCandidates.find(
    (candidate) =>
      candidate.route.destination.id ===
      baseline.recommendation.destinationMarketId,
  );
  if (
    recommended === undefined ||
    !sameJson(result.baseline.route, recommended.route)
  ) {
    return rejected(
      "Scenario response baseline route does not equal the verified artifact recommendation",
      ["baseline_artifact_verified"],
    );
  }

  return {
    status: "verified",
    result,
  };
}