import { CostCoverage } from "../ask/cost-coverage";
import { Panel } from "../ui/panel";
import { formatPaiseAsRupees } from "../../lib/format-money";
import type { DecisionArtifact } from "../../lib/decision/artifact.ts";
import type { ExpandedEstimate } from "../../lib/guided/expanded-estimate.ts";

function money(amount: number) {
  return `${amount < 0 ? "−" : ""}₹${formatPaiseAsRupees(Math.abs(amount))}`;
}

export function PlanningReport({ artifact, estimates }: { artifact: DecisionArtifact; estimates: ExpandedEstimate[] }) {
  return <Panel title="Planning estimate — all 18 cost considerations" className="mb-4"
    description="Same automatic estimates and market ranking as the comparison page. Research proxies are illustrative, not local quotes. This planning layer is recalculated after the baseline artifact is verified; it is not part of the verified artifact JSON.">
    <ol className="divide-y divide-border">
      {estimates.map((estimate, index) => {
        const route = artifact.rankedCandidates.find(candidate => candidate.route.destination.id === estimate.destinationMarketId)!.route;
        return <li key={estimate.destinationMarketId} className="py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><p className="font-semibold text-ink">{index + 1}. {route.destination.name}{index === 0 ? " — highest planning net" : ""}</p>
              <p className="mt-1 text-sm text-muted">Gross {money(route.grossSaleValuePaise)} − baseline seller costs {money(route.totalSellerBorneCostPaise)} − additional planning proxies {money(estimate.additionalCostPaise)}</p></div>
            <div className="text-right"><p className="font-semibold text-ink">{money(estimate.planningNetPaise)}</p><p className="text-xs text-muted">illustrative planning net</p></div>
          </div>
          <CostCoverage items={estimate.items} defaultOpen={index === 0} />
        </li>;
      })}
    </ol>
    <p className="mt-3 text-xs leading-5 text-muted">Conditional amounts, buyer-borne charges and unknowns are not deducted; overlapping services are combined. Actual payer, service, tax and rates can differ. Cultivation costs are not included.</p>
  </Panel>;
}
