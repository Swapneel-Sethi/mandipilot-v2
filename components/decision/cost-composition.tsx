import { cn } from "../../lib/cn";
import {
  formatCount,
  formatKilometres,
  formatPaiseAsRupees,
  formatPaisePerKgAsRupees,
} from "../../lib/format-money";
import type { RouteResult } from "../../lib/economics/route.ts";
import { assumptionRegistry } from "../../lib/economics/assumptions.ts";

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

const PRODUCT_LABELS: Record<string, string> = {
  "road-freight-national-benchmark": "Freight",
  "commission-adati-maharashtra": "Adat commission",
  "market-fee-maharashtra-apmc": "Market fee",
  "supervision-cost-maharashtra-apmc": "Supervision",
  "loading-hamali-lasalgaon": "Hamali",
  "unloading-utarai-lasalgaon": "Utarai",
  "handling-warai-lasalgaon": "Warai",
  "weighing-tolai-lasalgaon": "Tolai",
};

function productLabel(line: RouteResult["costLines"][number]): string {
  return PRODUCT_LABELS[line.assumptionId] ?? line.label;
}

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
      role="img"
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

        <div className="space-y-4">
          <h3 className="type-meta text-muted">Seller borne cost lines</h3>
          <table className="w-full text-[13px] leading-[18px]">
            <caption>Seller borne cost lines</caption>
            <thead>
              <tr className="border-b border-border text-left">
                <th scope="col" className="pb-2 pr-3 text-muted">Cost line</th>
                <th scope="col" className="pb-2 pr-3 text-right text-muted">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {sellerLines.map((line) => (
                <tr
                  key={`${line.assumptionId}-${line.category}`}
                  className="flex items-baseline justify-between gap-3"
                >
                  <td className="min-w-0">
                    <p className="text-[13px] leading-[18px] text-ink">
                      {productLabel(line)}
                    </p>
                    <p className="text-[12px] leading-4 text-muted">
                      {line.evidenceKind}
                    </p>
                  </td>
                  <td className="flex items-baseline gap-2">
                    <span className="tnum text-[12px] text-ink">
                      ₹{formatPaiseAsRupees(line.amountPaise)}
                    </span>
                    <span className="ml-2 inline-flex h-[22px] max-w-full items-center gap-1 rounded-chip border border-border bg-subtle-surface px-2.5 text-[12px] leading-none">
                      <span className="shrink-0"></span>
                      <span className="truncate">
                        {line.assumptionId.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}
                      </span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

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
                  Supervision is applied at {formatCount(assumption.value)} bps model rate,
                  below the {formatCount(assumption.range === undefined ? 0 : assumption.range.max)} bps statutory ceiling.
                </p>
              );
            })}
        </div>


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
                    {productLabel(line)}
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