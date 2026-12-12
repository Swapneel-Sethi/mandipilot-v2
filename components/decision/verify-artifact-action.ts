"use server";

import type { ArtifactVerificationResult } from "../../lib/decision/artifact.ts";
import {
  DecisionArtifactSchema,
  type DecisionArtifact,
  verifyDecisionArtifact,
} from "../../lib/decision/artifact.ts";

export type VerifyStoredDecisionArtifactInput = {
  requestedId: string;
  artifact: unknown;
};

export type VerifiedDecisionOutcome =
  | {
      status: "verified";
      artifact: DecisionArtifact;
      verification: ArtifactVerificationResult;
    }
  | {
      status: "rejected";
      failedCheckIds: readonly string[];
    };

function rejected(failedCheckIds: readonly string[]): VerifiedDecisionOutcome {
  return {
    status: "rejected",
    failedCheckIds,
  };
}

/**
 * Boundary for local browser JSON. Nothing read from browser storage is
 * displayed until it passes the same server-side artifact verifier used by the
 * compare and scenario APIs. The verifier re-checks the artifact schema, ranking,
 * recommendation, economics invariants, evidence, provenance, and the canonical
 * decision identity.
 */
export async function verifyStoredDecisionArtifact(
  input: VerifyStoredDecisionArtifactInput,
): Promise<VerifiedDecisionOutcome> {
  if (
    typeof input !== "object" ||
    input === null ||
    typeof input.requestedId !== "string" ||
    input.requestedId.trim().length === 0
  ) {
    return rejected(["decision_id_url_mismatch"]);
  }

  const verification = verifyDecisionArtifact(input.artifact);
  if (!verification.passed) {
    return rejected(verification.failedCheckIds);
  }

  const artifact = DecisionArtifactSchema.parse(input.artifact);
  if (artifact.decisionId !== input.requestedId) {
    return rejected(["decision_id_url_mismatch"]);
  }

  return {
    status: "verified",
    artifact,
    verification,
  };
}