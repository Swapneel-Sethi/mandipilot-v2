"use server";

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
  const verification = verifyDecisionArtifact(artifact);

  if (!verification.passed) {
    return rejected(verification.failedCheckIds);
  }

  if (artifact.decisionId !== input.requestedId) {
    return rejected(["decision_id_url_mismatch"]);
  }

  return { status: "verified", artifact, verification };
}