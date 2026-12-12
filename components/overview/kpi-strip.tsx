import { cn } from "@/lib/cn";

export type KpiItem = {
  label: string;
  value: string;
  /** Provenance line: where the number comes from. Never a forecast claim. */
  provenance: string;
};

export type KpiStripProps = {
  items: KpiItem[];
  className?: string;
};

/**
 * Compact enterprise KPI strip.
 *
 * Every value is paired with an explicit label and a provenance line naming
 * the validated source. Nothing here claims live, real-time, forecast, or
 * predicted data.
 */
export function KpiStrip({ items, className }: KpiStripProps) {
  return (
    <section
      aria-label="Snapshot summary"
      className={cn(
        "mb-4 rounded-panel border border-border bg-surface",
        className,
      )}
    >
      <dl className="flex overflow-x-auto">
        {items.map((item, index) => (
          <div
            key={item.label}
            className={cn(
              "min-w-[168px] flex-1 px-5 py-4",
              index > 0 && "border-l border-border",
            )}
          >
            <dt className="type-meta text-muted">{item.label}</dt>
            <dd className="tnum type-kpi mt-2 text-ink">{item.value}</dd>
            <dd className="type-meta mt-1 text-muted">{item.provenance}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}