import { cn } from "@/lib/cn";

const metrics = [
  {
    label: "Best available market",
    value: "—",
    secondary: "No verified prices",
  },
  {
    label: "Highest net realization",
    value: "—",
    secondary: "Awaiting market snapshot",
  },
  {
    label: "Average market spread",
    value: "—",
    secondary: "Awaiting market snapshot",
  },
  {
    label: "Data freshness",
    value: "—",
    secondary: "No snapshot loaded",
  },
];

export function KpiStrip() {
  return (
    <section
      aria-label="Market summary"
      className="mb-4 rounded-panel border border-border bg-surface"
    >
      <dl className="flex overflow-x-auto">
        {metrics.map((metric, index) => (
          <div
            key={metric.label}
            className={cn(
              "min-w-[168px] flex-1 px-5 py-4",
              index > 0 && "border-l border-border",
            )}
          >
            <dt className="type-meta text-muted">{metric.label}</dt>
            <dd className="type-kpi mt-2 text-ink">{metric.value}</dd>
            <dd className="type-meta mt-1 text-muted">{metric.secondary}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
