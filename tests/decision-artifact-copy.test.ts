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
import { verifyStoredDecisionArtifact } from "../components/decision/verify-artifact-action.ts";
import {
  copyDecisionArtifact,
  serializeDecisionArtifact,
  type DecisionArtifactClipboard,
} from "../components/decision/artifact-copy.ts";

const NASIK = "mkt-maharashtra-nashik-apmc-nasik-210c732adc";
const LASALGAON = "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b";
const SINNER = "mkt-maharashtra-nashik-apmc-sinner-baea073944";
const ONION_RED = "cmd-onion-red-4d86651905";

function stripComments(source: string): string {
  return source
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const COPY_SOURCE = stripComments(
  readFileSync(
    new URL("../components/decision/artifact-copy.ts", import.meta.url),
    "utf8",
  ),
);
const ACTION_SOURCE = stripComments(
  readFileSync(
    new URL("../components/decision/copy-artifact-action.tsx", import.meta.url),
    "utf8",
  ),
);
const REPORT_SOURCE = stripComments(
  readFileSync(
    new URL("../components/decision/decision-report.tsx", import.meta.url),
    "utf8",
  ),
);

const PROSE_KEYS = new Set([
  "answer",
  "assistant",
  "chat",
  "completion",
  "explanation",
  "message",
  "model",
  "narrative",
  "prose",
  "reply",
  "summary",
]);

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

function createClipboard(options?: {
  fail?: boolean;
}): { clipboard: DecisionArtifactClipboard; writes: string[] } {
  const writes: string[] = [];
  return {
    writes,
    clipboard: {
      writeText: async (text: string) => {
        if (options?.fail === true) {
          throw new Error("clipboard permission denied");
        }
        writes.push(text);
      },
    },
  };
}

function collectKeys(value: unknown, keys: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectKeys(item, keys);
    }
    return keys;
  }
  if (typeof value === "object" && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      keys.push(key);
      collectKeys(child, keys);
    }
  }
  return keys;
}

// ---------------------------------------------------------------------------
// 1. Copying serializes the actual verified artifact
// ---------------------------------------------------------------------------

test("copying the decision artifact serializes the actual verified artifact", async () => {
  const artifact = await apiArtifact();
  const verified = await verifyStoredDecisionArtifact({
    requestedId: artifact.decisionId,
    artifact,
  });
  assert.equal(verified.status, "verified");
  if (verified.status !== "verified") {
    return;
  }

  const { clipboard, writes } = createClipboard();
  const result = await copyDecisionArtifact(verified.artifact, clipboard);

  assert.equal(result.status, "copied");
  assert.equal(writes.length, 1);

  const text = writes[0];
  assert.equal(typeof text, "string");
  assert.equal(text.length > 0, true);

  const copied = JSON.parse(text) as DecisionArtifact;
  assert.deepEqual(copied, artifact, "copied JSON must equal the artifact");
  assert.equal(copied.decisionId, artifact.decisionId);
  assert.deepEqual(copied.rankedCandidates, artifact.rankedCandidates);
  assert.deepEqual(copied.recommendation, artifact.recommendation);
  assert.deepEqual(copied.economicsSummary, artifact.economicsSummary);
  assert.deepEqual(copied.provenance, artifact.provenance);
  assert.equal(
    copied.economicsSummary.netRealizationPaise,
    artifact.economicsSummary.netRealizationPaise,
    "economics must be copied, never recalculated",
  );
  assert.equal(verifyDecisionArtifact(copied).passed, true);
  assert.equal(encodeDecisionId(copied), artifact.decisionId);
});

test("the copied JSON is produced by one serializer and is deterministic", async () => {
  const artifact = await apiArtifact();
  const { clipboard, writes } = createClipboard();

  await copyDecisionArtifact(artifact, clipboard);
  await copyDecisionArtifact(artifact, clipboard);

  assert.equal(writes.length, 2);
  assert.equal(writes[0], writes[1]);
  assert.equal(writes[0], serializeDecisionArtifact(artifact));
  assert.equal((COPY_SOURCE.match(/JSON\.stringify\(/g) ?? []).length, 1);
  assert.match(COPY_SOURCE, /JSON\.stringify\(artifact, null, 2\)/);
});

// ---------------------------------------------------------------------------
// 2. No artifact means the action is unavailable
// ---------------------------------------------------------------------------

test("no decision artifact means the copy action is unavailable", async () => {
  const { clipboard, writes } = createClipboard();

  assert.equal((await copyDecisionArtifact(null, clipboard)).status, "unavailable");
  assert.equal(
    (await copyDecisionArtifact(undefined, clipboard)).status,
    "unavailable",
  );
  assert.equal(writes.length, 0, "nothing is written without an artifact");

  assert.match(ACTION_SOURCE, /const available = artifact !== null/);
  assert.match(ACTION_SOURCE, /disabled=\{!available\}/);
  assert.equal(
    (REPORT_SOURCE.match(/<CopyDecisionArtifactButton/g) ?? []).length,
    1,
    "the copy action is rendered once, inside the verified report only",
  );
});

// ---------------------------------------------------------------------------
// 3. The copied representation never uses model generated prose
// ---------------------------------------------------------------------------

test("the copied representation carries no model generated prose", async () => {
  const artifact = await apiArtifact();
  const { clipboard, writes } = createClipboard();
  await copyDecisionArtifact(artifact, clipboard);

  const copied = JSON.parse(writes[0]) as DecisionArtifact;

  assert.deepEqual(
    Object.keys(copied).sort(),
    Object.keys(artifact).sort(),
    "copied JSON must expose exactly the artifact fields",
  );
  assert.deepEqual(
    collectKeys(copied).sort(),
    collectKeys(artifact).sort(),
    "no extra nested keys may be added to the copied JSON",
  );

  for (const key of collectKeys(copied)) {
    assert.equal(PROSE_KEYS.has(key), false, `prose field ${key} is not allowed`);
  }

  assert.equal(/lib\/agent|agent\/runtime|agent\/tools/.test(COPY_SOURCE), false);
  assert.equal(/lib\/agent|agent\/runtime|agent\/tools/.test(ACTION_SOURCE), false);
  assert.match(COPY_SOURCE, /import type \{ DecisionArtifact \}/);
});

// ---------------------------------------------------------------------------
// 4. Existing Decision Artifact behavior remains unchanged
// ---------------------------------------------------------------------------

test("existing decision artifact behavior is unchanged by the copy action", async () => {
  const artifact = await apiArtifact();
  const before = JSON.stringify(artifact);
  const { clipboard, writes } = createClipboard();

  await copyDecisionArtifact(artifact, clipboard);
  assert.equal(writes.length, 1);
  assert.equal(JSON.stringify(artifact), before, "copying must not mutate the artifact");

  const verified = await verifyStoredDecisionArtifact({
    requestedId: artifact.decisionId,
    artifact,
  });
  assert.equal(verified.status, "verified");
  assert.equal(verifyDecisionArtifact(artifact).passed, true);
  assert.equal(encodeDecisionId(artifact), artifact.decisionId);

  assert.match(REPORT_SOURCE, /Copy decision artifact id/);
  assert.match(REPORT_SOURCE, /artifact\.decisionId/);
  assert.match(REPORT_SOURCE, /CopyDecisionArtifactButton artifact=\{artifact\}/);
  assert.match(REPORT_SOURCE, /aria-label="Verification passed"/);
  assert.match(REPORT_SOURCE, /artifact\.rankedCandidates/);
});

// ---------------------------------------------------------------------------
// Clipboard failure
// ---------------------------------------------------------------------------

test("clipboard failure produces a safe error state", async () => {
  const artifact = await apiArtifact();
  const { clipboard, writes } = createClipboard({ fail: true });

  const result = await copyDecisionArtifact(artifact, clipboard);

  assert.equal(result.status, "failed");
  assert.equal(writes.length, 0);
  assert.equal("error" in result, false);
  assert.match(ACTION_SOURCE, /Copy failed/);
  assert.match(ACTION_SOURCE, /role="status"/);
});
