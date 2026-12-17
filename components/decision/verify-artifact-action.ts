"use server";

import { ensureRuntimeRepository } from "../../lib/market/runtime-repository.ts";
import { repositoryForArtifact } from "../../lib/market/artifact-repository.ts";
import { expandedEstimates, type ExpandedEstimate } from "../../lib/guided/expanded-estimate.ts";
import { economicsContext, withEconomicsContext } from "../../lib/economics/context.ts";

import { DecisionArtifactSchema, type DecisionArtifact, verifyDecisionArtifact } from "../../lib/decision/artifact.ts";

export type VerifyDecisionArtifactInput = {
  requestedId: string;
  artifact: unknown;
};

export type VerifiedDecisionOutcome =
  | {
      status: "verified";
      artifact: DecisionArtifact;
      verification: ReturnType<typeof verifyDecisionArtifact>;
      expanded: ExpandedEstimate[] | null;
    }
  | {
      status: "rejected";
      failedCheckIds: readonly string[];
    };

function rejected(failedCheckIds: readonly string[]): VerifiedDecisionOutcome {
  return { status: "rejected", failedCheckIds };
}

/**
 * Boundary for local browser JSON. Nothing read from browser storage is
 * displayed until it passes the same server-side artifact verifier used by the
 * compare and scenario APIs.
 */
export async function verifyStoredDecisionArtifact(
  input: VerifyDecisionArtifactInput,
): Promise<VerifiedDecisionOutcome> {
  const parsed = DecisionArtifactSchema.safeParse(input.artifact);

  if (!parsed.success) {
    return rejected(["artifact_schema"]);
  }

  const artifact = parsed.data;
  const active = await ensureRuntimeRepository();
  const repository = await repositoryForArtifact(artifact, active);
  if (repository === null) return rejected(["snapshot_unavailable"]);
  const verification = withEconomicsContext(repository, () => verifyDecisionArtifact(artifact));

  if (!verification.passed) {
    return rejected(verification.failedCheckIds);
  }

  if (artifact.decisionId !== input.requestedId) {
    return rejected(["decision_id_url_mismatch"]);
  }

  // Recompute the planning view only after the original artifact is verified.
  // Storage scenarios have different assumptions and are deliberately not
  // reinterpreted as immediate-sale planning estimates.
  const expanded = artifact.request.storageDays || artifact.request.applyStorageShrinkage
    ? null
    : withEconomicsContext(repository, () => expandedEstimates(
        artifact.rankedCandidates.map(candidate => candidate.route),
        economicsContext().scheduleCommodityIds,
      ));
  return { status: "verified", artifact, verification, expanded };
}