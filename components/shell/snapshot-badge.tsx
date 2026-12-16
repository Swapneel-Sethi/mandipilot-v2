"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { InfoIcon, AlertCircleIcon, CheckIcon } from "@/components/icons";
import { cn } from "@/lib/cn";
import {
  SNAPSHOT_FRESHNESS_LABELS,
  getSnapshotFreshness,
  type SnapshotFreshness,
} from "./snapshot-freshness.ts";

/**
 * Validated snapshot provenance, read from the server-side repository by a
 * server parent. No data file is read here and no value is invented.
 */
export type SnapshotSourceProvenance = {
  id: string;
  publisher: string;
  dataset: string;
  url: string;
  method: string;
  capturedAt: string;
  publishedOrUpdatedAt?: string;
  hash: string;
};

export type SnapshotBadgeProps = {
  /** Canonical capture timestamp from `marketRepository.getSnapshotMetadata()`. */
  capturedAt: string;
  /** Supporting source-update timestamp, when recorded. */
  sourceUpdatedAt?: string;
  /** Snapshot content digest from the repository metadata. */
  sha256: string;
  /** Source identity from the repository source registry. */
  source: SnapshotSourceProvenance;
  /**
   * Injectable reference clock in epoch milliseconds. Supplying it makes the
   * first render deterministic without hydration, which is how the badge is
   * tested. It never overrides `capturedAt`, which is only ever read.
   */
  referenceNow?: number;
  /** Live refresh cadence applied only after hydration. */
  refreshIntervalMs?: number;
  className?: string;
};

const DEFAULT_REFRESH_INTERVAL_MS = 60_000;

const dotStyles: Record<SnapshotFreshness["state"], string> = {
  fresh: "bg-success",
  stale: "bg-danger",
  invalid: "bg-muted",
};

const stateTextStyles: Record<SnapshotFreshness["state"], string> = {
  fresh: "text-success",
  stale: "text-danger",
  invalid: "text-muted",
};

function subscribeToHydration(onChange: () => void): () => void {
  onChange();
  return () => {};
}

/**
 * Renders the validated snapshot provenance badge.
 *
 * The server render never derives a clock value, because a wall-clock age is
 * not reproducible during prerendering. Instead the server output shows the
 * exact captured timestamp and claims no freshness state; the state and age
 * appear once the component has hydrated. `referenceNow` can be supplied to
 * make a deterministic, clock-driven render for tests.
 */
export function SnapshotBadge({
  capturedAt,
  sourceUpdatedAt,
  sha256,
  source,
  referenceNow,
  refreshIntervalMs = DEFAULT_REFRESH_INTERVAL_MS,
  className,
}: SnapshotBadgeProps) {
  const capturedMs = Date.parse(capturedAt);
  const [now, setNow] = useState<number>(
    referenceNow ?? (Number.isNaN(capturedMs) ? 0 : capturedMs),
  );
  const hydrated = useSyncExternalStore(
    subscribeToHydration,
    () => true,
    () => false,
  );

  // The live clock starts only after hydration. The interval callback is an
  // imperative update, so no state is written during the effect itself, and
  // the canonical captured timestamp is never rewritten.
  useEffect(() => {
    if (referenceNow !== undefined) {
      return;
    }
    const kick = window.setTimeout(() => {
      setNow(Date.now());
    }, 0);
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, refreshIntervalMs);
    return () => {
      window.clearTimeout(kick);
      window.clearInterval(timer);
    };
  }, [referenceNow, refreshIntervalMs]);

  const freshness = getSnapshotFreshness(capturedAt, now, sourceUpdatedAt);
  const stateVisible = hydrated || referenceNow !== undefined;
  const stateLabel = stateVisible
    ? SNAPSHOT_FRESHNESS_LABELS[freshness.state]
    : "Snapshot captured";
  const ageLabel = stateVisible
    ? freshness.state === "invalid"
      ? "Timestamp invalid"
      : (freshness.ageLabel ?? "")
    : (freshness.capturedAtLabel ?? "");

  const StateIcon =
    !stateVisible || freshness.state === "invalid"
      ? InfoIcon
      : freshness.state === "fresh"
        ? CheckIcon
        : AlertCircleIcon;

  return (
    <span
      role="status"
      data-freshness={stateVisible ? freshness.state : "pending"}
      aria-label={`${stateLabel}${ageLabel ? ` · ${ageLabel}` : ""}`}
      className={cn(
        "inline-flex h-[22px] max-w-full items-center gap-1.5 rounded-chip border border-border bg-surface px-2.5 text-[12px] leading-none text-muted",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "h-1.5 w-1.5 shrink-0 rounded-full",
          stateVisible ? dotStyles[freshness.state] : "bg-muted",
        )}
      />
      <StateIcon
        aria-hidden="true"
        className={cn(
          "h-3.5 w-3.5 shrink-0",
          stateVisible ? stateTextStyles[freshness.state] : "text-muted",
        )}
      />
      <span className="truncate font-display">{stateLabel}</span>
      <span className="truncate font-display tabular-nums text-muted">
        {ageLabel}
      </span>
      <details className="relative shrink-0">
        <summary
          aria-label="Snapshot provenance details"
          className="cursor-pointer list-none rounded-control p-0.5 text-muted hover:bg-subtle-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action"
        >
          <InfoIcon aria-hidden="true" className="h-3.5 w-3.5" />
        </summary>
        <div className="absolute right-0 top-[calc(100%+8px)] z-50 w-[320px] rounded-panel border border-border bg-surface p-3">
          <p className="font-display text-[13px] font-medium text-ink">
            Snapshot provenance
          </p>
          <dl className="mt-2 grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)] gap-x-3 gap-y-1.5 font-sans text-[12px] leading-4">
            <dt className="text-muted">Snapshot SHA-256</dt>
            <dd className="break-all font-mono text-[11px] text-ink">
              {sha256}
            </dd>
            <dt className="text-muted">Captured</dt>
            <dd className="text-ink">
              {freshness.capturedAtLabel ?? "Unavailable"}
            </dd>
            <dt className="text-muted">Source updated</dt>
            <dd className="text-ink">
              {freshness.sourceUpdatedAtLabel ?? "Unavailable"}
            </dd>
            <dt className="text-muted">Source</dt>
            <dd className="text-ink">{source.dataset}</dd>
            <dt className="text-muted">Publisher</dt>
            <dd className="text-ink">{source.publisher}</dd>
            <dt className="text-muted">Method</dt>
            <dd className="text-ink">{source.method}</dd>
            <dt className="text-muted">Source URL</dt>
            <dd className="break-all text-[11px] text-ink">
              <a
                href={source.url}
                className="text-action-strong hover:underline"
                target="_blank"
                rel="noreferrer"
              >
                {source.url}
              </a>
            </dd>
          </dl>
          <p className="mt-3 border-t border-border pt-2 font-sans text-[11px] leading-4 text-muted">
            {source.method === "official_fallback" ? "Prices were obtained from a third-party AGMARKNET mirror." : "Prices were obtained from the recorded official source."} This is a captured snapshot, not live or real time.
          </p>
        </div>
      </details>
    </span>
  );
}