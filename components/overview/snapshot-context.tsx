"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";
import type { OverviewOpportunities } from "@/components/overview/overview-data.ts";
import { getSnapshotFreshness } from "@/components/shell/snapshot-freshness.ts";

type SnapshotContextProps = {
  data: OverviewOpportunities;
  /** Canonical capture timestamp from the repository. */
  capturedAt: string;
  sourceUpdatedAt?: string;
  /** Newest observation date, from the validated snapshot. */
  snapshotDate: string | null;
  className?: string;
};

function subscribeToHydration(onChange: () => void): () => void {
  onChange();
  return () => {};
}

function formatCount(value: number): string {
  return value.toLocaleString("en-IN");
}

/** Concise scope tags derived from the verified route result. */
function scopeTags(
  data: OverviewOpportunities,
): Array<{ id: string; appliesTo: string }> {
  const seen = new Map<string, string>();
  for (const row of data.rows) {
    for (const assumption of row.assumptionAppliesTo) {
      if (!seen.has(assumption.id)) {
        seen.set(assumption.id, assumption.appliesTo);
      }
    }
  }
  return [...seen.entries()]
    .map(([id, appliesTo]) => ({ id, appliesTo }))
    .sort((left, right) => left.id.localeCompare(right.id));
}

function isSharedMarketCharge(appliesTo: string): boolean {
  return /Lasalgaon APMC|market schedule rate/i.test(appliesTo);
}

export function SnapshotContext({
  data,
  capturedAt,
  sourceUpdatedAt,
  snapshotDate,
  className,
}: SnapshotContextProps) {
  // The freshness state comes from the existing snapshot status module. The
  // initial clock derives from a prop, never `Date.now()`, so the server and
  // client render identically; the live state appears after hydration.
  const capturedMs = Date.parse(capturedAt);
  const [now, setNow] = useState<number>(
    Number.isNaN(capturedMs) ? 0 : capturedMs,
  );
  const hydrated = useSyncExternalStore(
    subscribeToHydration,
    () => true,
    () => false,
  );

  useEffect(() => {
    const kick = window.setTimeout(() => {
      setNow(Date.now());
    }, 0);
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 60_000);
    return () => {
      window.clearTimeout(kick);
      window.clearInterval(timer);
    };
  }, []);

  const freshness = getSnapshotFreshness(capturedAt, now, sourceUpdatedAt);
  const freshnessState = hydrated ? freshness.state : "pending";
  const freshnessLabel = !hydrated
    ? "Snapshot captured"
    : freshness.state === "fresh"
      ? "Snapshot current"
      : freshness.state === "stale"
        ? "Snapshot stale"
        : "Timestamp invalid";

  const { context } = data;
  const shared = scopeTags(data);
  const marketScoped = shared.filter((scope) =>
    isSharedMarketCharge(scope.appliesTo),
  );
  const modelRates = shared.filter(
    (scope) =>
      !isSharedMarketCharge(scope.appliesTo) &&
      /benchmark|model rate|statutory ceiling applied uniformly/i.test(
        scope.appliesTo,
      ),
  );

  return (
    <Panel
      title="Opportunity context"
      action={
        <Badge
          variant={
            freshnessState === "stale"
              ? "danger"
              : freshnessState === "fresh"
                ? "success"
                : "outline"
          }
        >
          {freshnessLabel}
        </Badge>
      }
      className={className}
    >
      <dl className="divide-y divide-border">
        <Row label="Origin" value={`${context.originMarketName} · ${context.originDistrict}`} />
        <Row
          label="Commodity / variety"
          value={`${context.commodityName}${
            context.commodityVariety ? ` · ${context.commodityVariety}` : ""
          }`}
        />
        <Row label="Quantity" value={`${formatCount(context.quantityKg)} kg`} />
        <Row label="Price selection" value={context.priceField} />
        <Row label="Grade" value={context.grade} />
        <Row
          label="Comparison objective"
          value={context.objective.replace(/_/g, " ")}
        />
        <Row label="Snapshot date" value={snapshotDate ?? "Not available"} />
        <Row label="Distance method" value="Haversine straight line, estimated" />
      </dl>

      <p className="mt-4 border-l-2 border-action bg-action-tint px-3 py-2 text-[12px] leading-4 text-ink-soft">
        Economics use versioned benchmark assumptions where destination
        specific charges are unavailable.
      </p>

      {marketScoped.length > 0 ? (
        <div className="mt-3">
          <p className="type-meta font-medium text-ink">
            Market-charge assumption scope
          </p>
          <p className="mt-1 text-[12px] leading-4 text-muted">
            {marketScoped.length} charged items reuse the Lasalgaon APMC
            schedule rate. They are not observed destination charges at every
            compared market. The 4 percent adat and hamali, utarai, warai and
            tolai rates come from that schedule.
          </p>
          <ul className="mt-2 space-y-1">
            {marketScoped.map((scope) => (
              <li
                key={scope.id}
                className="text-[12px] leading-4 text-muted"
              >
                <span className="font-mono text-[11px] text-ink-soft">
                  {scope.id}
                </span>{" "}
                — {scope.appliesTo}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {modelRates.length > 0 ? (
        <div className="mt-3">
          <p className="type-meta font-medium text-ink">Model rates</p>
          <ul className="mt-2 space-y-1">
            {modelRates.map((scope) => (
              <li key={scope.id} className="text-[12px] leading-4 text-muted">
                <span className="font-mono text-[11px] text-ink-soft">
                  {scope.id}
                </span>{" "}
                — {scope.appliesTo}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className="mt-4 text-[12px] leading-4 text-muted">
        Observed prices come from the validated official snapshot. Distance,
        seller borne cost, net realization and rank are derived; net
        realization is not profit. Location proxies can represent wider
        administrative areas rather than market yards. Not live or real time.
      </p>
    </Panel>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
      <dt className="text-[12px] leading-4 text-muted">{label}</dt>
      <dd className="text-right text-[13px] leading-[18px] text-ink-soft">
        {value}
      </dd>
    </div>
  );
}