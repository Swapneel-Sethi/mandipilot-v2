import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../components/ask/agent-console.tsx", import.meta.url), "utf8");

test("Ask does not display or accumulate a history of prompts and answers", () => {
  assert.doesNotMatch(source, /Ask history|RunSummary|setRuns|conversation:\s*runs/);
  assert.match(source, /setAnswer\(""\)/);
  assert.match(source, /\{answer\s*\.split/);
});

test("removing Ask history preserves current decision artifact access", () => {
  assert.match(source, /saveDecisionArtifact\(event\.decisionArtifact/);
  assert.match(source, /previousDecisionArtifact/);
});
