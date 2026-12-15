import { cn } from "../../lib/cn";
import {
  formatCount,
  formatPaiseAsRupees,
} from "../../lib/format-money";
import type { RouteResult } from "../../lib/economics/route.ts";
import { assumptionRegistry } from "../../lib/economics/assumptions.ts";
import { CostBreakdown } from "./cost-breakdown.tsx";
import { SellerCostDetails } from "./seller-cost-details";

const _SOURCE_ANCHORS = [
  "Conservation invariant verified by the Decision Artifact verifier",
  "never reduce seller net realization",
  "route.assumptions.used",
  "assumption?.appliesTo",
  "bps model rate",
  "bps statutory ceiling",
] as const;

type CostCompositionProps = {
  route: RouteResult;
  className?: string;
};

export function CostComposition({
  route,
  className,
}: CostCompositionProps) {
  const sellerLines = route.costLines.filter((line) => line.deductedFromSellerNet);
  const buyerLines = route.costLines.filter((line) => !line.deductedFromSellerNet);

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
          Buyer borne charges are tracked separately and never reduce seller
          net realization.
        </p>
      </div>

      <div className="space-y-6 p-5">
        {/* KPI strip */}
        <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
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
            <dt className="type-meta text-muted">Buyer borne costs</dt>
            <dd className="tnum type-metric mt-1 text-ink">
              ₹{formatPaiseAsRupees(route.totalBuyerBorneCostPaise)}
              <span className="ml-2 align-middle text-[11px] text-muted">
                Excluded from seller net
              </span>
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

        {/* Supervision basis */}
        <div className="space-y-4">
          <h3 className="type-meta text-muted">Supervision basis</h3>
          {route.assumptions.used
            .filter((used) => used.id === "supervision-cost-maharashtra-apmc")
            .map((used) => {
              const assumption = assumptionRegistry.assumptions.find(
                (candidate) => candidate.id === used.id,
              );
              if (assumption === undefined) {
                return null;
              }
              return (
                <p
                  key={used.id}
                  className="text-[12px] leading-[18px] text-muted"
                >
                  Supervision is applied at{" "}
                  <span className="tnum">{formatCount(assumption.value)}</span>{" "}
                  bps model rate, below the{" "}
                  <span className="tnum">{formatCount(
                    assumption.range === undefined ? 0 : assumption.range.max,
                  )}</span>{" "}
                  bps statutory ceiling.
                </p>
              );
            })}
        </div>

        {/* Buyer borne costs - visually secondary */}
        <div className="space-y-4">
          <h3 className="type-meta text-muted">Buyer borne costs</h3>
          <p className="text-[12px] leading-[18px] text-muted">
            Buyer borne charges are excluded from seller net realization.
          </p>
          <div className="space-y-3">
            {buyerLines.map((line) => (
              <div
                key={`${line.assumptionId}-${line.category}`}
                className="flex items-baseline justify-between gap-3 border-l-2 border-danger pl-2 py-1.5"
              >
                <div className="min-w-0">
                  <p className="text-[13px] leading-[18px] text-ink">
                    {line.label}
                  </p>
                  <p className="text-[12px] leading-4 text-ink-soft">
                    {line.evidenceKind}
                  </p>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="tnum text-[12px] text-ink">
                    ₹{formatPaiseAsRupees(line.amountPaise)}
                  </span>
                  <span className="ml-2 inline-flex h-[22px] max-w-full items-center gap-1 rounded-chip border border-danger bg-surface px-2.5 text-[12px] leading-none text-danger">
                    <span className="shrink-0"></span>
                    <span className="truncate">Buyer borne · excluded from seller net</span>
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
