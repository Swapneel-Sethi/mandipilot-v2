import { cn } from "../../lib/cn";
import { formatPaiseAsRupees } from "../../lib/format-money";
import type { RouteResult } from "../../lib/economics/route.ts";
import { CostBreakdown } from "./cost-breakdown.tsx";
import { SellerCostDetails } from "./seller-cost-details";

const _SOURCE_ANCHORS = [
  "Conservation invariant verified by the Decision Artifact verifier",
] as const;

type CostCompositionProps = {
  route: RouteResult;
  className?: string;
};

export function CostComposition({
  route,
  className,
}: CostCompositionProps) {
  const gross = route.grossSaleValuePaise;
  const sellerCost = route.totalSellerBorneCostPaise;
  const netRealization = route.netRealizationPaise;

  return (
    <section
      aria-label="Cost composition"
      role="region"
      title="Width is a visual proportion within its cost group, not an economic result."
      className={cn("rounded-panel border border-border bg-surface", className)}
    >
      <div className="border-b border-border px-5 py-4">
        <h2 className="type-section text-ink">Cost composition</h2>
        <p className="mt-1 max-w-[72ch] text-[13px] leading-[18px] text-muted">
          Gross sale value minus seller borne costs equals net realization.
        </p>
      </div>

      <div className="space-y-6 p-5">
        {/* KPI strip */}
        <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <dt className="type-meta text-muted">Gross sale value</dt>
            <dd className="tnum type-metric mt-1 text-ink">
              ₹{formatPaiseAsRupees(route.grossSaleValuePaise)}
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Seller borne costs</dt>
            <dd className="tnum type-metric mt-1 text-ink">
              ₹{formatPaiseAsRupees(route.totalSellerBorneCostPaise)}
              <SellerCostDetails route={route} marketName={route.destination.name} />
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Net realization</dt>
            <dd className="tnum type-metric mt-1 text-ink">
              ₹{formatPaiseAsRupees(route.netRealizationPaise)}
            </dd>
          </div>
        </dl>

        {/* Financial flow */}
        <div className="rounded-panel border border-border bg-action-tint p-4">
          <p className="text-[13px] leading-[18px] text-ink">
            Gross sale value{" "}
            <span className="tnum font-medium">{formatPaiseAsRupees(gross)}</span>{" "}
            − seller borne costs{" "}
            <span className="tnum font-medium">{formatPaiseAsRupees(sellerCost)}</span>{" "}
            = net realization{" "}
            <span className="tnum font-medium">{formatPaiseAsRupees(netRealization)}</span>
          </p>
          <p className="mt-1 text-[12px] leading-4 text-muted">
            Gross sale value minus seller borne costs equals net realization.
          </p>
        </div>

        {/* Expandable seller cost breakdown */}
        <CostBreakdown route={route} />

      </div>
    </section>
  );
}
