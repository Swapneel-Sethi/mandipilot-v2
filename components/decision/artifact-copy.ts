import type { DecisionArtifact } from "../../lib/decision/artifact.ts";

/**
 * The one canonical JSON representation used by the Decision Artifact copy
 * action. The artifact passed here is always the exact object returned by the
 * deterministic runtime after verification, so this function only serializes.
 * It never builds, reshapes, recalculates, or re-derives any artifact value.
 */
export function serializeDecisionArtifact(artifact: DecisionArtifact): string {
  return JSON.stringify(artifact, null, 2);
}

export type DecisionArtifactClipboard = {
  writeText: (text: string) => Promise<void>;
};

export type CopyDecisionArtifactResult =
  | { status: "copied" }
  | { status: "unavailable" }
  | { status: "failed" };

/**
 * Copies the canonical artifact JSON. No artifact means the action is
 * unavailable rather than copying a partial or invented representation, and a
 * clipboard rejection degrades to a safe failure state with no error detail
 * surfaced to the reader.
 */
export async function copyDecisionArtifact(
  artifact: DecisionArtifact | null | undefined,
  clipboard: DecisionArtifactClipboard | null | undefined,
): Promise<CopyDecisionArtifactResult> {
  if (artifact === null || artifact === undefined) {
    return { status: "unavailable" };
  }

  if (clipboard === null || clipboard === undefined) {
    return { status: "failed" };
  }

  try {
    await clipboard.writeText(serializeDecisionArtifact(artifact));
    return { status: "copied" };
  } catch {
    return { status: "failed" };
  }
}
