import { cn } from "@/lib/cn";
import type { OverviewOpportunities } from "@/components/overview/overview-data.ts";

type BasisBarProps = {
  /** Validated opportunity context, economics, and assumption scopes. */
  data: OverviewOpportunities;
  /** Newest observation date from the validated snapshot. */
  snapshotDate: string | null;
  className?: string;
};

function formatCount(value: number): string {
  return value.toLocaleString("en-IN");
}

/** Scope of a shared assumption, read from the verified route result. */
function scopeOf(appliesTo: string): string {
  if (/market schedule rate/i.test(appliesTo)) {
    return "market schedule rate";
  }
  if (/Lasalgaon APMC/i.test(appliesTo)) {
    return "Lasalgaon APMC";
  }
  if (/statutory ceiling applied uniformly/i.test(appliesTo)) {
    return "statutory ceiling, model rate";
  }
  if (/model rate/i.test(appliesTo)) {
    return "model rate";
  }
  if (/benchmark/i.test(appliesTo)) {
    return "model rate";
  }
  return "shared assumption";
}

function uniqueAssumptions(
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

function BasisItem({
  label,
  value,
  meta,
}: {
  label: string;
  value: string;
  meta?: string;
}) {
  return (
    <div className="min-w-0 px-1 py-2 sm:px-3">
      <dt className="type-meta text-muted">{label}</dt>
      <dd className="mt-0.5 truncate font-display text-[13px] font-medium leading-5 text-ink">
        {value}
      </dd>
      {meta ? (
        <dd className="type-meta mt-0.5 text-muted">{meta}</dd>
      ) : null}
    </div>
  );
}

export function BasisBar({ data, snapshotDate, className }: BasisBarProps) {
  const { context } = data;
  const assumptions = uniqueAssumptions(data);
  const modelRates = assumptions.filter((assumption) =>
    /benchmark|model rate|statutory ceiling applied uniformly/i.test(
      assumption.appliesTo,
    ),
  );
  const marketScoped = assumptions.filter((assumption) =>
    /Lasalgaon APMC|market schedule rate/i.test(assumption.appliesTo),
  );
  const buyerBorne = data.rows[0]?.buyerBorneCostPaise ?? null;

  const items: Array<{ label: string; value: string; meta?: string }> = [
    {
      label: "Origin",
      value: context.originMarketName,
      meta: context.originDistrict,
    },
    {
      label: "Commodity / variety",
      value: context.commodityName,
      meta: context.commodityVariety ?? undefined,
    },
    {
      label: "Quantity",
      value: `${formatCount(context.quantityKg)} kg`,
    },
    {
      label: "Price selection",
      value: `Observed ${context.priceField} price`,
    },
    {
      label: "Grade",
      value: `Explicit grade · ${context.grade}`,
    },
    {
      label: "Candidate scope",
      value: `${formatCount(data.candidateCountConsidered)} of ${formatCount(
        data.candidatePoolSize,
      )} nearest validated markets`,
    },
    {
      label: "Objective",
      value: "Highest seller net realization",
      meta: context.objective.replace(/_/g, " "),
    },
    {
      label: "Snapshot date",
      value: snapshotDate ?? "Not available",
      meta: "Observed snapshot, not live",
    },
    {
      label: "Distance method",
      value: "Estimated Haversine distance",
      meta: "Straight-line, not road routing",
    },
  ];

  return (
    <section
      aria-label="Decision basis"
      className={cn(
        "mb-4 rounded-panel border border-border bg-surface px-4 py-3 sm:px-5",
        className,
      )}
    >
      <dl className="grid grid-cols-1 gap-x-4 divide-y divide-border sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-3 xl:grid-cols-5">
        {items.map((item) => (
          <BasisItem
            key={item.label}
            label={item.label}
            value={item.value}
            meta={item.meta}
          />
        ))}
      </dl>

      <details className="mt-3 rounded-control border border-border">
        <summary className="cursor-pointer list-none rounded-control px-3 py-2 text-[12px] font-medium leading-4 text-ink hover:bg-subtle-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action">
          Economic assumptions
          <span className="ml-2 font-normal text-muted">
            {formatCount(assumptions.length)} named, versioned
          </span>
        </summary>
        <div className="border-t border-border px-3 py-2">
          <p className="text-[12px] leading-4 text-muted">
            Charges use versioned model assumptions where
            destination-specific cost data is unavailable. Observed market
            prices come from the validated market snapshot; destination
            specific commercial charges are not part of that price model, so
            versioned benchmark or market schedule rates are applied. Every
            scope below is read from the verified route result via
            assumptions.used and appliesTo, not assumed by the interface.
          </p>

          {marketScoped.length > 0 ? (
            <p className="mt-2 border-l-2 border-action bg-action-tint px-2.5 py-1.5 text-[12px] leading-4 text-ink-soft">
              {formatCount(marketScoped.length)} commercial charges reuse the
              Lasalgaon APMC market schedule rate because destination
              specific cost data is unavailable. They are model rates, not
              observed destination charges.
            </p>
          ) : null}

          {modelRates.length > 0 ? (
            <ul className="mt-2 space-y-1">
              {modelRates.map((assumption) => (
                <li
                  key={assumption.id}
                  className="text-[12px] leading-4 text-muted"
                >
                  <span className="font-mono text-[11px] text-ink-soft">
                    {assumption.id}
                  </span>{" "}
                  — {scopeOf(assumption.appliesTo)}.{" "}
                  {assumption.appliesTo}
                </li>
              ))}
            </ul>
          ) : null}

          {buyerBorne !== null ? (
            <p className="mt-2 text-[12px] leading-4 text-muted">
              Buyer borne charges of {formatCount(buyerBorne)} paise are
              excluded from seller net realization.
            </p>
          ) : null}

          <p className="mt-2 text-[12px] leading-4 text-muted">
            Full methodology and source detail is on{" "}
            <a
              href="/sources"
              className="font-medium text-action-strong hover:underline"
            >
              Sources
            </a>
            .
          </p>
        </div>
      </details>
    </section>
  );
}
