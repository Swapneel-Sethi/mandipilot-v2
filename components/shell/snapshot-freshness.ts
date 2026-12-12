/**
 * Snapshot freshness policy and pure helpers.
 *
 * Every function here is deliberately time-injectable so the rendered state is
 * deterministic for a given `now` and can be tested without touching a clock.
 * The canonical `capturedAt` value is never rewritten: it is only read.
 */

/** A snapshot is flagged stale once it is older than one day. */
export const SNAPSHOT_FRESHNESS_THRESHOLD_HOURS = 24;

export const SNAPSHOT_FRESHNESS_THRESHOLD_MS =
  SNAPSHOT_FRESHNESS_THRESHOLD_HOURS * 60 * 60 * 1_000;

export const SNAPSHOT_FRESHNESS_STATES = [
  "fresh",
  "stale",
  "invalid",
] as const;

export type SnapshotFreshnessState =
  (typeof SNAPSHOT_FRESHNESS_STATES)[number];

export type SnapshotFreshness = {
  state: SnapshotFreshnessState;
  /** Canonical capture timestamp from the validated snapshot. */
  capturedAt: string | null;
  /** Supporting source-update timestamp, when the snapshot records one. */
  sourceUpdatedAt: string | null;
  /** Null for the invalid state: an age is never fabricated. */
  ageSeconds: number | null;
  ageLabel: string | null;
  capturedAtLabel: string | null;
  sourceUpdatedAtLabel: string | null;
  reason: string | null;
};

/**
 * Formats an instant without `toLocaleString`, which varies by machine locale
 * and would make the rendered badge non-deterministic across environments.
 */
export function formatSnapshotTimestamp(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return null;
  }
  const date = new Date(parsed);
  const year = String(date.getUTCFullYear()).padStart(4, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  const seconds = String(date.getUTCSeconds()).padStart(2, "0");
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds} UTC`;
}

/**
 * Formats a non-negative age in sensible units. Negative input is clamped to
 * zero so clock skew never renders a negative age.
 */
export function formatSnapshotAge(ageSeconds: number | null): string | null {
  if (ageSeconds === null) {
    return null;
  }
  if (!Number.isFinite(ageSeconds) || ageSeconds < 0) {
    return "just now";
  }

  if (ageSeconds < 60) {
    return "just now";
  }
  const minutes = Math.floor(ageSeconds / 60);
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = Math.floor(ageSeconds / 3_600);
  if (hours < 24) {
    return `${hours} hr`;
  }
  const days = Math.floor(ageSeconds / 86_400);
  return `${days} ${days === 1 ? "day" : "days"}`;
}

/**
 * Applies the explicit freshness policy.
 *
 * - `fresh`: snapshot age <= 24 hours
 * - `stale`: snapshot age > 24 hours
 * - `invalid`: `capturedAt` cannot be parsed
 *
 * Clock skew (a negative age) is clamped to zero so the badge never shows a
 * negative age, and the canonical `capturedAt` is preserved untouched.
 */
export function getSnapshotFreshness(
  capturedAt: string | null,
  now: number,
  sourceUpdatedAt?: string | null,
): SnapshotFreshness {
  const captured = capturedAt ?? null;
  const updated = sourceUpdatedAt ?? null;

  if (captured === null || captured.trim().length === 0) {
    return {
      state: "invalid",
      capturedAt: null,
      sourceUpdatedAt: updated,
      ageSeconds: null,
      ageLabel: null,
      capturedAtLabel: null,
      sourceUpdatedAtLabel: formatSnapshotTimestamp(updated),
      reason: "Snapshot capture timestamp is missing",
    };
  }

  const capturedMs = Date.parse(captured);
  if (Number.isNaN(capturedMs)) {
    return {
      state: "invalid",
      capturedAt: captured,
      sourceUpdatedAt: updated,
      ageSeconds: null,
      ageLabel: null,
      capturedAtLabel: null,
      sourceUpdatedAtLabel: formatSnapshotTimestamp(updated),
      reason: "Snapshot capture timestamp cannot be parsed",
    };
  }

  if (!Number.isFinite(now)) {
    return {
      state: "invalid",
      capturedAt: captured,
      sourceUpdatedAt: updated,
      ageSeconds: null,
      ageLabel: null,
      capturedAtLabel: formatSnapshotTimestamp(captured),
      sourceUpdatedAtLabel: formatSnapshotTimestamp(updated),
      reason: "Reference time cannot be parsed",
    };
  }

  const skewAdjusted = Math.max(0, now - capturedMs);
  const ageSeconds = Math.floor(skewAdjusted / 1_000);

  return {
    state: skewAdjusted <= SNAPSHOT_FRESHNESS_THRESHOLD_MS ? "fresh" : "stale",
    capturedAt: captured,
    sourceUpdatedAt: updated,
    ageSeconds,
    ageLabel: formatSnapshotAge(ageSeconds),
    capturedAtLabel: formatSnapshotTimestamp(captured),
    sourceUpdatedAtLabel: formatSnapshotTimestamp(updated),
    reason: null,
  };
}

/** Human readable state copy. Never claims the snapshot is live or real time. */
export const SNAPSHOT_FRESHNESS_LABELS: Record<
  SnapshotFreshnessState,
  string
> = {
  fresh: "Snapshot current",
  stale: "Snapshot stale",
  invalid: "Snapshot timestamp invalid",
};