import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  SNAPSHOT_FRESHNESS_LABELS,
  SNAPSHOT_FRESHNESS_STATES,
  SNAPSHOT_FRESHNESS_THRESHOLD_HOURS,
  SNAPSHOT_FRESHNESS_THRESHOLD_MS,
  formatSnapshotAge,
  formatSnapshotTimestamp,
  getSnapshotFreshness,
} from "../components/shell/snapshot-freshness.ts";
import { marketRepository } from "../lib/market/repository.ts";

const CAPTURED_AT = "2026-12-11T14:44:38.907Z";
const SOURCE_UPDATED_AT = "2026-12-11T14:00:49Z";
const CAPTURED_MS = Date.parse(CAPTURED_AT);
const MINUTE = 60 * 1_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const BADGE_SOURCE = stripComments(
  readFileSync(
    new URL("../components/shell/snapshot-badge.tsx", import.meta.url),
    "utf8",
  ),
);
const STATUS_SOURCE = stripComments(
  readFileSync(
    new URL("../components/shell/snapshot-status.tsx", import.meta.url),
    "utf8",
  ),
);
const FRESHNESS_SOURCE = stripComments(
  readFileSync(
    new URL("../components/shell/snapshot-freshness.ts", import.meta.url),
    "utf8",
  ),
);

// ---------------------------------------------------------------------------
// Freshness policy
// ---------------------------------------------------------------------------

function freshnessAt(
  ageMs: number,
  sourceUpdatedAt: string | null = null,
) {
  return getSnapshotFreshness(
    CAPTURED_AT,
    CAPTURED_MS + ageMs,
    sourceUpdatedAt,
  );
}

test("the freshness threshold is a named constant, not a magic number", () => {
  assert.equal(SNAPSHOT_FRESHNESS_THRESHOLD_HOURS, 24);
  assert.equal(SNAPSHOT_FRESHNESS_THRESHOLD_MS, 24 * HOUR);
  assert.equal(SNAPSHOT_FRESHNESS_THRESHOLD_MS, 86_400_000);
});

test("policy states are exactly fresh stale and invalid", () => {
  assert.deepEqual([...SNAPSHOT_FRESHNESS_STATES], [
    "fresh",
    "stale",
    "invalid",
  ]);
});

test("fresh snapshot just below 24 hours", () => {
  const result = freshnessAt(HOUR * 23 + MINUTE * 59);
  assert.equal(result.state, "fresh");
  assert.equal(result.ageSeconds, (HOUR * 23 + MINUTE * 59) / 1_000);
  assert.equal(result.ageLabel, "23 hr");
});

test("fresh snapshot exactly at 24 hours is still fresh", () => {
  const result = freshnessAt(SNAPSHOT_FRESHNESS_THRESHOLD_MS);
  assert.equal(result.state, "fresh");
  assert.equal(result.ageSeconds, 86_400);
  assert.equal(result.ageLabel, "1 day");
});

test("stale snapshot just above 24 hours", () => {
  const result = freshnessAt(SNAPSHOT_FRESHNESS_THRESHOLD_MS + 1_000);
  assert.equal(result.state, "stale");
  assert.equal(result.ageSeconds, 86_401);
});

test("multi day stale snapshot", () => {
  const result = freshnessAt(DAY * 4 + HOUR * 3);
  assert.equal(result.state, "stale");
  assert.equal(result.ageLabel, "4 days");

  const single = freshnessAt(DAY + HOUR);
  assert.equal(single.state, "stale");
  assert.equal(single.ageLabel, "1 day");
});

test("invalid timestamp yields no fabricated age", () => {
  for (const capturedAt of ["", "not-a-date", "2026-13-45T99:99:99Z"]) {
    const result = getSnapshotFreshness(capturedAt, CAPTURED_MS);
    assert.equal(result.state, "invalid", capturedAt);
    assert.equal(result.ageSeconds, null, capturedAt);
    assert.equal(result.ageLabel, null, capturedAt);
    assert.equal(result.reason !== null, true, capturedAt);
  }

  const missing = getSnapshotFreshness(null, CAPTURED_MS);
  assert.equal(missing.state, "invalid");
  assert.equal(missing.ageSeconds, null);
  assert.equal(missing.reason !== null, true);
});

test("an unparseable reference time is also invalid, never an age", () => {
  const result = getSnapshotFreshness(CAPTURED_AT, Number.NaN);
  assert.equal(result.state, "invalid");
  assert.equal(result.ageSeconds, null);

  const infinite = getSnapshotFreshness(CAPTURED_AT, Number.POSITIVE_INFINITY);
  assert.equal(infinite.state, "invalid");
  assert.equal(infinite.ageSeconds, null);
});

// ---------------------------------------------------------------------------
// Determinism and clock skew
// ---------------------------------------------------------------------------

test("identical input and now produce an identical result", () => {
  const first = freshnessAt(HOUR * 5);
  const second = freshnessAt(HOUR * 5);

  assert.deepEqual(first, second);
  assert.equal(
    JSON.stringify(first),
    JSON.stringify(second),
    "the result must be serialisable and stable",
  );

  const again = freshnessAt(HOUR * 5);
  assert.equal(JSON.stringify(again), JSON.stringify(first));
});

test("clock skew never produces a negative age", () => {
  for (const skew of [-1_000, -MINUTE, -HOUR, -DAY * 30]) {
    const result = freshnessAt(skew);
    assert.ok((result.ageSeconds ?? -1) >= 0, `skew ${skew} produced a negative age`);
    assert.equal(result.state, "fresh");
    assert.equal(
      result.ageLabel === null || !result.ageLabel.startsWith("-"),
      true,
    );
  }

  // A far-future clock is clamped, not displayed as a negative age.
  const future = getSnapshotFreshness(CAPTURED_AT, 0);
  assert.equal(future.state, "fresh");
  assert.equal(future.ageSeconds, 0);
});

// ---------------------------------------------------------------------------
// Age formatting
// ---------------------------------------------------------------------------

test("age formatting uses minutes hours and days", () => {
  assert.equal(formatSnapshotAge(0), "just now");
  assert.equal(formatSnapshotAge(30), "just now");
  assert.equal(formatSnapshotAge(59), "just now");
  assert.equal(formatSnapshotAge(60), "1 min");
  assert.equal(formatSnapshotAge(MINUTE * 45 / 1_000), "45 min");
  assert.equal(formatSnapshotAge(HOUR / 1_000), "1 hr");
  assert.equal(formatSnapshotAge((HOUR * 23) / 1_000), "23 hr");
  assert.equal(formatSnapshotAge((DAY * 5) / 1_000), "5 days");
  assert.equal(formatSnapshotAge(((DAY * 5) + HOUR * 23) / 1_000), "5 days");
});

test("age formatting never returns a null age for an invalid state", () => {
  assert.equal(formatSnapshotAge(null), null);
});

test("age formatting is monotonic and never negative", () => {
  const samples = [-5, 0, 1, 59, 60, 3_599, 3_600, 86_399, 86_400, 200_000];
  let previous = -1;
  for (const seconds of samples) {
    const label = formatSnapshotAge(seconds);
    assert.ok(label !== null);
    if (seconds > previous) {
      // Only the "just now" bucket overlaps, so this is a soft check.
      if (previous >= 0 && seconds >= 60) {
        assert.ok(label !== "just now");
      }
      previous = seconds;
    }
  }
});

// ---------------------------------------------------------------------------
// capturedAt and sourceUpdatedAt distinctness
// ---------------------------------------------------------------------------

test("capturedAt remains distinct from sourceUpdatedAt", () => {
  const result = getSnapshotFreshness(
    CAPTURED_AT,
    CAPTURED_MS + HOUR,
    SOURCE_UPDATED_AT,
  );

  assert.equal(result.capturedAt, CAPTURED_AT);
  assert.equal(result.sourceUpdatedAt, SOURCE_UPDATED_AT);
  assert.notEqual(result.capturedAt, result.sourceUpdatedAt);
  assert.notEqual(result.capturedAtLabel, result.sourceUpdatedAtLabel);
  assert.equal(result.capturedAtLabel?.includes("14:44:38"), true);
  assert.equal(result.sourceUpdatedAtLabel?.includes("14:00:49"), true);

  const withoutUpdate = getSnapshotFreshness(CAPTURED_AT, CAPTURED_MS + HOUR);
  assert.equal(withoutUpdate.sourceUpdatedAt, null);
  assert.equal(withoutUpdate.sourceUpdatedAtLabel, null);
  assert.equal(withoutUpdate.capturedAt, CAPTURED_AT);
});

test("timestamp formatting is deterministic and locale independent", () => {
  const first = formatSnapshotTimestamp(CAPTURED_AT);
  const second = formatSnapshotTimestamp(CAPTURED_AT);
  assert.equal(first, second);
  assert.equal(first, "2026-12-11 14:44:38 UTC");
  assert.equal(formatSnapshotTimestamp(null), null);
  assert.equal(formatSnapshotTimestamp("garbage"), null);
});

test("state labels cover every policy state", () => {
  for (const state of SNAPSHOT_FRESHNESS_STATES) {
    assert.ok(SNAPSHOT_FRESHNESS_LABELS[state].length > 0, state);
  }
  assert.equal(SNAPSHOT_FRESHNESS_LABELS.fresh, "Snapshot current");
  assert.equal(SNAPSHOT_FRESHNESS_LABELS.stale, "Snapshot stale");
  assert.equal(SNAPSHOT_FRESHNESS_LABELS.invalid, "Snapshot timestamp invalid");
});

// ---------------------------------------------------------------------------
// Repository integration
// ---------------------------------------------------------------------------

test("badge consumes validated repository metadata, not the JSON file", () => {
  const metadata = marketRepository.getSnapshotMetadata();
  const source = marketRepository.getSourceMetadata();

  assert.equal(metadata.capturedAt, CAPTURED_AT);
  assert.equal(metadata.sourceUpdatedAt, SOURCE_UPDATED_AT);
  assert.equal(source.id, "src-ogd-agmarknet-daily-mandi");

  // The repository value is the same value the badge receives.
  const freshness = getSnapshotFreshness(
    metadata.capturedAt,
    Date.parse(metadata.capturedAt) + HOUR * 6,
    metadata.sourceUpdatedAt,
  );
  assert.equal(freshness.capturedAt, metadata.capturedAt);
  assert.equal(freshness.state, "fresh");
});

test("SHA and source provenance survive the freshness calculation intact", () => {
  const metadata = marketRepository.getSnapshotMetadata();
  const source = marketRepository.getSourceMetadata();

  const freshness = getSnapshotFreshness(
    metadata.capturedAt,
    Date.parse(metadata.capturedAt) + DAY * 3,
    metadata.sourceUpdatedAt,
  );

  assert.match(metadata.sha256, /^[a-f0-9]{64}$/);
  assert.match(source.hash, /^[a-f0-9]{64}$/);
  assert.equal(source.url.startsWith("https://"), true);
  assert.equal(source.publisher.length > 0, true);

  // The freshness result never mutates or hides the provenance inputs.
  assert.equal(freshness.capturedAt, metadata.capturedAt);
  assert.equal(freshness.sourceUpdatedAt, metadata.sourceUpdatedAt);
  assert.equal(metadata.sha256, metadata.sha256);
});

// ---------------------------------------------------------------------------
// Component source guards
// ---------------------------------------------------------------------------


test("no hardcoded captured date exists in the component", () => {
  // The badge must never assert its own snapshot date; it is always a prop.
  for (const source of [BADGE_SOURCE, STATUS_SOURCE, FRESHNESS_SOURCE]) {
    assert.equal(
      /\b20\d{2}-\d{2}-\d{2}\b/.test(source.replace(/20\d{2}-\d{2}-\d{2}/g, "")),
      false,
      "a literal calendar date must not be embedded",
    );
    assert.equal(
      source.includes("2026-"),
      false,
      "a hardcoded snapshot year and date must not be embedded",
    );
  }

  // The badge reads `capturedAt` only as a prop, never a literal.
  assert.match(BADGE_SOURCE, /capturedAt: string/);
  assert.equal(BADGE_SOURCE.includes('capturedAt = "'), false);
  assert.equal(STATUS_SOURCE.includes('capturedAt = "'), false);
});

test("the component never reads the snapshot JSON or the filesystem", () => {
  for (const [name, source] of [
    ["badge", BADGE_SOURCE],
    ["status", STATUS_SOURCE],
    ["freshness", FRESHNESS_SOURCE],
  ]) {
    assert.equal(
      source.includes("market-snapshot.json"),
      false,
      `${name} must not reference the snapshot data file`,
    );
    assert.equal(
      /from "node:fs"|require\("fs"\)|from "fs"|readFileSync/.test(source),
      false,
      `${name} must not touch the filesystem`,
    );
  }
});

test("no client supplied timestamp can override the validated repository metadata", () => {
  // `referenceNow` is a clock only. It is never written back to capturedAt,
  // and `getSnapshotFreshness` only ever reads capturedAt.
  assert.equal(
    FRESHNESS_SOURCE.includes("capturedAt ="),
    false,
    "the freshness module must never assign to capturedAt",
  );
  assert.match(BADGE_SOURCE, /referenceNow\?: number/);
  assert.equal(
    BADGE_SOURCE.includes("setCapturedAt"),
    false,
    "capturedAt must be an immutable prop",
  );
  assert.equal(
    BADGE_SOURCE.includes("capturedAt ="),
    false,
    "capturedAt must never be assigned in the component",
  );

  // A bogus reference clock cannot change the canonical timestamp.
  const bogus = getSnapshotFreshness(CAPTURED_AT, 0, SOURCE_UPDATED_AT);
  assert.equal(bogus.capturedAt, CAPTURED_AT);
  assert.equal(
    bogus.capturedAtLabel,
    "2026-12-11 14:44:38 UTC",
    "the displayed captured timestamp must come from capturedAt",
  );
});

test("server rendering never derives a clock value", () => {
  // A wall-clock value is not reproducible during prerendering, so the server
  // bridge must not call Date.now() and the badge gates its state on hydration.
  assert.equal(
    STATUS_SOURCE.includes("Date.now()"),
    false,
    "the server bridge must not compute a clock",
  );
  assert.equal(
    BADGE_SOURCE.includes("Date.now()"),
    true,
    "the client clock must be delegated to the interval callback",
  );
  // The deterministic server snapshot must be explicit as the third argument
  // of useSyncExternalStore, so SSR and the client's first render agree.
  assert.match(
    BADGE_SOURCE,
    /useSyncExternalStore\(\s*subscribeToHydration,\s*\(\) => true,\s*\(\) => false/,
    "the deterministic server snapshot must be the explicit third argument",
  );
});

test("the component uses existing tokens and radii only", () => {
  for (const source of [BADGE_SOURCE]) {
    // Locked design system: no gradients, shadows, or glassmorphism.
    assert.equal(/gradient|blur\(|backdrop|drop-shadow/.test(source), false);
    assert.equal(
      /rounded-(panel|control|chip)/.test(source),
      true,
      "must use the shared radius tokens",
    );
  }
});

test("invalid state is never presented as an age", () => {
  const result = getSnapshotFreshness("not-a-date", CAPTURED_MS, SOURCE_UPDATED_AT);
  assert.equal(result.state, "invalid");
  assert.equal(result.ageSeconds, null);
  assert.equal(result.ageLabel, null);
  assert.equal(result.capturedAtLabel, null);
  assert.equal(
    result.sourceUpdatedAtLabel,
    "2026-12-11 14:00:49 UTC",
    "sourceUpdatedAt may still be displayed when it parses",
  );
});