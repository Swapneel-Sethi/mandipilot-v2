import { cn } from "@/lib/cn";
import {
  formatCount,
  formatPaiseAsRupees,
} from "@/lib/format-money";
import { assumptionRegistry } from "../../lib/economics/assumptions.ts";
import type { RouteResult } from "../../lib/economics/route.ts";

type CostCompositionProps = {
  route: RouteResult;
  /** Verified by the artifact verifier, not calculated by this component. */
  conservationVerified: boolean;
  className?: string;
};

function productLabel(line: RouteResult["costLines"][number]): string {
  if (line.category === "freight") {
    return "Freight";
  }
  if (line.category === "commission") {
    return "Adat commission";
  }
  if (line.category === "statutory_fee") {
    if (line.assumptionId.includes("market-fee")) {
      return "Market fee";
    }
    if (line.assumptionId.includes("supervision")) {
      return "Supervision";
    }
  }
  if (line.assumptionId.includes("loading")) {
    return "Hamali";
  }
  if (line.assumptionId.includes("unloading")) {
    return "Utarai";
  }
  if (line.assumptionId.includes("handling")) {
    return "Warai";
  }
  if (line.assumptionId.includes("weighing")) {
    return "Tolai";
  }
  return line.label;
}

function evidenceKindLabel(kind: string): string {
  if (kind === "official_market_schedule") {
    return "Official market schedule";
  }
  if (kind === "official_benchmark") {
    return "Official benchmark";
  }
  if (kind === "model_assumption") {
    return "Model assumption";
  }
  return kind;
}

function payerLabel(line: RouteResult["costLines"][number]): string {
  return line.deductedFromSellerNet ? "Seller borne" : "Buyer borne";
}

function supervisionRates(assumptionId: string): {
  modelRate: string;
  statutoryCeiling: string;
} | null {
  if (!assumptionId.includes("supervision")) {
    return null;
  }

  const assumption = assumptionRegistry.assumptions.find(
    (candidate) => candidate.id === assumptionId,
  );
  if (assumption === undefined) {
    return null;
  }

  return {
    modelRate: `${formatCount(assumption.value)} bps model rate`,
    statutoryCeiling:
      assumption.range === undefined
        ? "No statutory ceiling recorded"
        : `${formatCount(assumption.range.max)} bps statutory ceiling`,
  };
}

function BarSegment({
  label,
  amountPaise,
  widthPercent,
  tone,
  excluded,
}: {
  label: string;
  amountPaise: number;
  widthPercent: number;
  tone: "gross" | "seller" | "buyer";
  excluded?: boolean;
}) {
  const width = Math.max(2, Math.min(100, widthPercent));

  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-3">
        <p className="min-w-0 truncate text-[12px] leading-4 text-ink-soft">
          {label}
          {excluded ? " · excluded from seller net" : ""}
        </p>
        <p className="tnum shrink-0 text-[12px] leading-4 text-ink">
          ₹{formatPaiseAsRupees(amountPaise)}
        </p>
      </div>
      <div
        role="img"
        aria-label={`${label} bar: ₹${formatPaiseAsRupees(
          amountPaise,
        )}${excluded ? ", excluded from seller net" : ""}. Width is a visual proportion within its cost group, not an economic result.`}
        className={cn(
          "mt-1 h-2 rounded-control border",
          tone === "gross" && "border-border bg-subtle-surface",
          tone === "seller" && "border-border bg-muted",
          tone === "buyer" && "border-border bg-border",
        )}
        style={{ width: `${width}%` }}
      />
    </div>
  );
}

export function CostComposition({
  route,
  conservationVerified,
  className,
}: CostCompositionProps) {
  const sellerLines = route.costLines.filter(
    (line) => line.deductedFromSellerNet,
  );
  const buyerLines = route.costLines.filter(
    (line) => !line.deductedFromSellerNet,
  );
  const assumptionScopeById = new Map(
    route.assumptions.used.map((assumption) => [
      assumption.id,
      assumption,
    ]),
  );

  return (
    <section
      aria-label="Cost composition"
      className={cn(
        "rounded-panel border border-border bg-surface",
        className,
      )}
    >
      <div className="border-b border-border px-5 py-4">
        <h2 className="type-section text-ink">Cost composition</h2>
        <p className="mt-1 max-w-[72ch] text-[13px] leading-[18px] text-muted">
          Values are read from the verified Decision Artifact. Buyer-borne charges
          are shown separately and never reduce seller net realization.
        </p>
      </div>

      <div className="space-y-6 p-5">
        <dl
          aria-label="Cost composition totals"
          className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4"
        >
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
            </dd>
          </div>
          <div>
            <dt className="type-meta text-muted">Net realization</dt>
            <dd className="tnum type-metric mt-1 text-ink">
              ₹{formatPaiseAsRupees(route.netRealizationPaise)}
            </dd>
          </div>
        </dl>

        <div className="rounded-panel border border-border bg-canvas p-4">
          <p className="text-[13px] leading-[18px] text-ink">
            Gross sale value ₹{formatPaiseAsRupees(route.grossSaleValuePaise)} −
            seller borne costs ₹
            {formatPaiseAsRupees(route.totalSellerBorneCostPaise)} = net
            realization ₹{formatPaiseAsRupees(route.netRealizationPaise)}
          </p>
          <p className="mt-1 text-[12px] leading-4 text-muted">
            {conservationVerified
              ? "Conservation invariant verified by the Decision Artifact verifier. This component performs no arithmetic."
              : "Conservation invariant is unavailable because the artifact verification summary did not mark it as passed."}
          </p>
        </div>

        <div className="space-y-4">
          <div>
            <h3 className="type-meta text-muted">Seller borne cost bars</h3>
            <div className="mt-2 space-y-3">
              {sellerLines.map((line) => (
                <BarSegment
                  key={`seller-${line.assumptionId}-${line.category}`}
                  label={productLabel(line)}
                  amountPaise={line.amountPaise}
                  widthPercent={
                    route.totalSellerBorneCostPaise === 0
                      ? 0
                      : (line.amountPaise / route.totalSellerBorneCostPaise) *
                        100
                  }
                  tone="seller"
                />
              ))}
            </div>
          </div>

          <div>
            <h3 className="type-meta text-muted">Buyer borne cost bars</h3>
            <div className="mt-2 space-y-3">
              {buyerLines.map((line) => (
                <BarSegment
                  key={`buyer-${line.assumptionId}-${line.category}`}
                  label={productLabel(line)}
                  amountPaise={line.amountPaise}
                  widthPercent={
                    route.totalBuyerBorneCostPaise === 0
                      ? 0
                      : (line.amountPaise / route.totalBuyerBorneCostPaise) *
                        100
                  }
                  tone="buyer"
                  excluded
                />
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] border-collapse text-[13px]">
            <caption className="sr-only">
              Cost line table, the text equivalent of the seller-borne and
              buyer-borne bars. Amounts are canonical integer paise converted to
              Indian rupees for display.
            </caption>
            <thead>
              <tr className="border-b border-border text-left">
                <th
                  scope="col"
                  className="type-meta py-2 pr-3 font-medium text-muted"
                >
                  Cost line
                </th>
                <th
                  scope="col"
                  className="type-meta py-2 pr-3 text-right font-medium text-muted"
                >
                  Amount
                </th>
                <th
                  scope="col"
                  className="type-meta py-2 pr-3 font-medium text-muted"
                >
                  Bearer
                </th>
                <th
                  scope="col"
                  className="type-meta py-2 pr-3 font-medium text-muted"
                >
                  Evidence kind
                </th>
                <th
                  scope="col"
                  className="type-meta py-2 pr-3 font-medium text-muted"
                >
                  Assumption ID/version
                </th>
                <th
                  scope="col"
                  className="type-meta py-2 pr-3 font-medium text-muted"
                >
                  Scope/applicability
                </th>
              </tr>
            </thead>
            <tbody>
              {route.costLines.map((line) => {
                const assumption = assumptionScopeById.get(line.assumptionId);
                const supervision = supervisionRates(line.assumptionId);

                return (
                  <tr
                    key={`row-${line.assumptionId}-${line.category}`}
                    className="border-b border-border last:border-b-0"
                  >
                    <td className="py-2 pr-3 text-ink">
                      {productLabel(line)}
                      {line.deductedFromSellerNet ? null : (
                        <span className="ml-2 text-[12px] text-ink-soft">
                          Excluded from seller net
                        </span>
                      )}
                    </td>
                    <td className="tnum py-2 pr-3 text-right text-ink">
                      ₹{formatPaiseAsRupees(line.amountPaise)}
                    </td>
                    <td className="py-2 pr-3 text-ink-soft">
                      {payerLabel(line)}
                    </td>
                    <td className="py-2 pr-3 text-ink-soft">
                      {evidenceKindLabel(line.evidenceKind)}
                    </td>
                    <td className="break-all py-2 pr-3 text-[11px] text-ink-soft">
                      {assumption === undefined
                        ? "Not recorded in artifact"
                        : `${line.assumptionId} · ${assumption.version}`}
                    </td>
                    <td className="py-2 pr-3 text-[12px] leading-4 text-ink-soft">
                      {assumption?.appliesTo ??
                        "Not recorded in artifact"}
                      {supervision === null
                        ? null
                        : ` · ${supervision.modelRate} · ${supervision.statutoryCeiling}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}