import { guidedCostCoverage } from "@/lib/economics/cost-coverage";
import type { RouteResult } from "@/lib/economics/route";
import { formatPaiseAsRupees } from "@/lib/format-money";

export function CostCoverage({ route }: { route: RouteResult }) {
  const labels = { estimated: "Estimate included", partial: "Partial estimate", not_estimated: "Not estimated", not_deducted: "Not deducted" } as const;
  return <details className="mt-3 w-full text-left text-xs leading-5 text-muted">
    <summary className="cursor-pointer font-medium text-action-strong">See cost coverage and missing items</summary>
    <ul className="mt-2 space-y-2">
      {guidedCostCoverage(route).map(item => <li key={item.id}><strong className="text-ink">{item.label}: {labels[item.status]}{item.amountPaise === undefined ? "" : ` — ₹${formatPaiseAsRupees(item.amountPaise)}`}</strong>. {item.note}</li>)}
    </ul>
  </details>;
}
