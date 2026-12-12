import type { DecisionArtifact } from "../../lib/decision/artifact.ts";

/**
 * Single local-browser artifact store used by the compare flow and the Decision
 * Artifact page. It stores verified opaque artifacts only. It never stores raw
 * source payloads, credentials, or recommendation text that has not already
 * passed server-side verification before being written here.
 */
export const DECISION_ARTIFACT_STORAGE_KEY =
  "mandipilot.v2.decision-artifacts.v1";

export type DecisionArtifactStorage = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem"
>;

type DecisionArtifactEnvelope = {
  version: 1;
  artifacts: Record<string, DecisionArtifact>;
};

export type DecisionArtifactReadResult =
  | {
      status: "stored";
      artifact: DecisionArtifact;
    }
  | {
      status: "not_found";
    }
  | {
      status: "invalid";
      reason: string;
    };

type EnvelopeReadResult =
  | {
      status: "missing";
    }
  | {
      status: "invalid";
      reason: string;
    }
  | {
      status: "envelope";
      envelope: DecisionArtifactEnvelope;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readEnvelope(
  storage: DecisionArtifactStorage,
): EnvelopeReadResult {
  let raw: string | null;
  try {
    raw = storage.getItem(DECISION_ARTIFACT_STORAGE_KEY);
  } catch {
    return {
      status: "invalid",
      reason: "Local artifact storage could not be read",
    };
  }

  if (raw === null || raw.trim().length === 0) {
    return { status: "missing" };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      status: "invalid",
      reason: "Local artifact storage is not valid JSON",
    };
  }

  if (!isRecord(parsed)) {
    return {
      status: "invalid",
      reason: "Local artifact storage must contain an object",
    };
  }

  if (parsed.version !== 1 || !isRecord(parsed.artifacts)) {
    return {
      status: "invalid",
      reason: "Local artifact storage envelope is unsupported",
    };
  }

  return {
    status: "envelope",
    envelope: {
      version: 1,
      artifacts: parsed.artifacts as Record<string, DecisionArtifact>,
    },
  };
}

export function readDecisionArtifactById(
  id: string,
  storage: DecisionArtifactStorage,
): DecisionArtifactReadResult {
  const existing = readEnvelope(storage);
  if (existing.status === "missing") {
    return { status: "not_found" };
  }
  if (existing.status === "invalid") {
    return existing;
  }

  if (!(id in existing.envelope.artifacts)) {
    return { status: "not_found" };
  }

  return {
    status: "stored",
    artifact: existing.envelope.artifacts[id] as DecisionArtifact,
  };
}

/**
 * Writes one verified opaque artifact. The caller received it from the compare
 * API, but it is never treated as trusted until the artifact verifier re-runs
 * on read.
 */
export function saveDecisionArtifact(
  artifact: unknown,
  storage: DecisionArtifactStorage,
): DecisionArtifact {
  if (!isRecord(artifact)) {
    throw new Error("Decision artifact must be an object");
  }

  const decisionId = artifact.decisionId;
  if (typeof decisionId !== "string" || decisionId.trim().length === 0) {
    throw new Error("Decision artifact must contain a decision id");
  }

  const existing = readEnvelope(storage);
  if (existing.status === "invalid") {
    throw new Error(existing.reason);
  }

  const typed = artifact as DecisionArtifact;
  const previous =
    existing.status === "envelope"
      ? existing.envelope.artifacts[decisionId]
      : undefined;
  if (
    previous !== undefined &&
    JSON.stringify(previous) !== JSON.stringify(typed)
  ) {
    throw new Error(
      "A different artifact is already stored for this decision id",
    );
  }

  const nextEnvelope: DecisionArtifactEnvelope =
    existing.status === "envelope"
      ? {
          version: 1,
          artifacts: {
            ...existing.envelope.artifacts,
            [decisionId]: typed,
          },
        }
      : { version: 1, artifacts: { [decisionId]: typed } };

  storage.setItem(
    DECISION_ARTIFACT_STORAGE_KEY,
    JSON.stringify(nextEnvelope),
  );
  return typed;
}