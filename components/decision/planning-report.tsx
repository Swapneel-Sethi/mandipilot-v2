import { CostCoverage } from "../ask/cost-coverage";
import { Panel } from "../ui/panel";
import { formatPaiseAsRupees } from "../../lib/format-money";
import type { DecisionArtifact } from "../../lib/decision/artifact.ts";
import type { ExpandedEstimate } from "../../lib/guided/expanded-estimate.ts";

function money(amount: number) {
  return `${amount < 0 ? "−" : ""}₹${formatPaiseAsRupees(Math.abs(amount))}`;
}

export function PlanningReport({ artifact, estimates }: { artifact: DecisionArtifact; estimates: ExpandedEstimate[] }) {
  return <Panel title="Seller net — 12 estimated deductions" className="mb-4"
    description="Same 12 seller-paid assumptions and ranking as the comparison page. Illustrative scenario, not actual charges or a local quote. Seller liability is assumed even where charges may legally be buyer-borne.">
    <ol className="divide-y divide-border">
      {estimates.map((estimate, index) => {
        const route = artifact.rankedCandidates.find(candidate => candidate.route.destination.id === estimate.destinationMarketId)!.route;
        return <li key={estimate.destinationMarketId} className="py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><p className="font-semibold text-ink">{index + 1}. {route.destination.name}{index === 0 ? " — highest planning net" : ""}</p>
              <p className="mt-1 text-sm text-muted">Gross {money(route.grossSaleValuePaise)} − 12 seller deductions {money(estimate.totalSellerCostsPaise)}</p></div>
            <div className="text-right"><p className="font-semibold text-ink">{money(estimate.planningNetPaise)}</p><p className="text-xs text-muted">illustrative planning net</p></div>
          </div>
          <CostCoverage items={estimate.items} defaultOpen={index === 0} />
        </li>;
      })}
    </ol>
    <p className="mt-3 text-xs leading-5 text-muted">All 12 items are deducted in this scenario. Commission and market fee may be buyer-borne, and brokerage may overlap commission. One day of storage and a separate first-mile leg are assumed. Actual costs, payer and applicability can differ substantially. Cultivation costs are not included.</p>
  </Panel>;
}
