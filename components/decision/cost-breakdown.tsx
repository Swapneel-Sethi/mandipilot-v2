"use client";

import { useState } from "react";
import { cn } from "../../lib/cn";
import {
  formatPaiseAsRupees,
} from "../../lib/format-money";
import type { RouteResult } from "../../lib/economics/route.ts";
import {
  getAssumption,
  type EconomicAssumption,
} from "../../lib/economics/assumptions.ts";

const PRODUCT_LABELS: Record<string, string> = {
  "road-freight-national-benchmark": "Transport / Freight",
  "commission-adati-maharashtra": "Adat commission",
  "market-fee-maharashtra-apmc": "Market fee",
  "supervision-cost-maharashtra-apmc": "Supervision",
  "loading-hamali-lasalgaon": "Loading / Hamali",
  "unloading-utarai-lasalgaon": "Unloading / Utarai",
  "handling-warai-lasalgaon": "Handling / Warai",
  "weighing-tolai-lasalgaon": "Weighing / Tolai",
  "storage-cost-configurable": "Storage",
  "storage-shrinkage-rice-cag": "Rice storage shrinkage",
  "storage-shrinkage-wheat-cag": "Wheat storage shrinkage",
  "post-harvest-loss-perishables": "Perishable post-harvest loss",
};

function productLabel(
  line: RouteResult["costLines"][number],
): string {
  return PRODUCT_LABELS[line.assumptionId] ?? line.label;
}

function rupees(paise: number): string {
  return formatPaiseAsRupees(paise);
}

function paisePerQuintalLabel(unit: string): string {
  if (unit === "paise_per_quintal") return "paise per quintal";
  if (unit === "paise_per_tonne_km") return "paise per tonne-km";
  if (unit === "paise_per_quintal_per_month")
    return "paise per quintal per month";
  if (unit === "basis_points") return "basis points";
  return unit;
}

type CostBreakdownProps = {
  route: RouteResult;
  className?: string;
};

function evidenceBadge(kind: string): string {
  switch (kind) {
    case "official_market_schedule":
      return "Official market schedule";
    case "official_benchmark":
      return "Official benchmark";
    case "statutory":
      return "Statutory";
    case "model_assumption":
      return "Model assumption";
    default:
      return kind;
  }
}

function getAssumptionMetadata(
  assumptionId: string,
): EconomicAssumption | null {
  try {
    return getAssumption(assumptionId);
  } catch {
    return null;
  }
}

function formatAssumptionValue(assumption: EconomicAssumption): string {
  if (assumption.unit === "basis_points") {
    return `${assumption.value} bps`;
  }
  if (assumption.unit === "paise_per_quintal") {
    return `₹${formatPaiseAsRupees(assumption.value)} per quintal`;
  }
  if (assumption.unit === "paise_per_tonne_km") {
    return `₹${formatPaiseAsRupees(assumption.value)} per tonne-km`;
  }
  if (assumption.unit === "paise_per_quintal_per_month") {
    return `₹${formatPaiseAsRupees(assumption.value)} per quintal per month`;
  }
  return `${assumption.value} ${assumption.unit}`;
}

type EvidencePanelProps = {
  line: RouteResult["costLines"][number];
  assumption: EconomicAssumption | null;
  onClose: () => void;
};

function EvidencePanel({
  line,
  assumption,
  onClose,
}: EvidencePanelProps) {
  return (
    <div className="mt-4 border border-border rounded-panel p-4 bg-surface">
      <div className="flex items-center justify-between mb-3">
        <h3 className="type-meta text-muted">Evidence detail</h3>
        <button
          className="h-6 w-6 rounded-full border border-border bg-surface flex items-center justify-center text-[11px]"
          onClick={onClose}
          aria-label="Collapse evidence"
        >
          −
        </button>
      </div>

      {assumption === null ? (
        <p className="text-[12px] leading-[18px] text-muted">
          Assumption metadata is unavailable for this cost line.
        </p>
      ) : (
        <div className="space-y-3 text-[12px] leading-[18px]">
          <div className="grid grid-cols-2 gap-x-4 gap-y-2">
            <div>
              <dt className="type-meta text-muted">Calculated amount</dt>
              <dd className="tnum text-ink">
                {rupees(line.amountPaise)}
              </dd>
            </div>
            <div>
              <dt className="type-meta text-muted">Rate / basis</dt>
              <dd className="text-ink">
                {paisePerQuintalLabel(assumption.unit)}
              </dd>
            </div>
            <div className="col-span-2">
              <dt className="type-meta text-muted">Calculation</dt>
              <dd className="text-ink break-all">
                {line.basis}
              </dd>
            </div>
            <div>
              <dt className="type-meta text-muted">Evidence type</dt>
              <dd className="text-ink">
                {evidenceBadge(assumption.evidenceKind)}
              </dd>
            </div>
            <div>
              <dt className="type-meta text-muted">Source title</dt>
              <dd className="text-ink break-all">
                {assumption.sourceTitle}
              </dd>
            </div>
            <div className="col-span-2">
              <dt className="type-meta text-muted">Jurisdiction</dt>
              <dd className="text-ink break-all">
                {assumption.jurisdiction}
              </dd>
            </div>
            <div>
              <dt className="type-meta text-muted">Assumption value</dt>
              <dd className="tnum text-ink">
                {formatAssumptionValue(assumption)}
              </dd>
            </div>
            <div>
              <dt className="type-meta text-muted">Assumption version</dt>
              <dd className="tnum text-ink">
                {assumption.version}
              </dd>
            </div>
            <div>
              <dt className="type-meta text-muted">Effective date</dt>
              <dd className="text-ink break-all">
                {assumption.effectiveDate}
              </dd>
            </div>
            {assumption.effectiveDateNote !== undefined && (
              <div className="col-span-2">
                <dt className="type-meta text-muted">Effective date note</dt>
                <dd className="text-ink-soft break-all">
                  {assumption.effectiveDateNote}
                </dd>
              </div>
            )}
            <div>
              <dt className="type-meta text-muted">Applies to</dt>
              <dd className="text-ink break-all">
                {assumption.appliesTo}
              </dd>
            </div>
            {assumption.limitations !== undefined && (
              <div className="col-span-2">
                <dt className="type-meta text-muted">Limitations</dt>
                <dd className="text-ink-soft break-all">
                  {assumption.limitations}
                </dd>
              </div>
            )}
            {assumption.legalReference !== undefined && (
              <div className="col-span-2">
                <dt className="type-meta text-muted">Legal reference</dt>
                <dd className="text-ink break-all">
                  {assumption.legalReference}
                </dd>
              </div>
            )}
            <div className="col-span-2">
              <dt className="type-meta text-muted">Source retrieved</dt>
              <dd className="text-ink-soft break-all">
                {assumption.sourceRetrievedAt}
              </dd>
            </div>
            {assumption.sourceUrl !== undefined ? (
              <div className="col-span-2">
                <dt className="type-meta text-muted">Verify source</dt>
                <dd className="flex items-baseline gap-2">
                  <a
                    className="break-all font-medium text-action-strong hover:underline"
                    href={assumption.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open official source ↗
                  </a>
                </dd>
              </div>
            ) : (
              <div className="col-span-2">
                <dt className="type-meta text-muted">Verify source</dt>
                <dd className="text-ink-soft break-all">
                  Source unavailable
                </dd>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function CostBreakdown({
  route,
  className,
}: CostBreakdownProps) {
  const sellerLines = route.costLines.filter(
    (line) => line.deductedFromSellerNet,
  );
  const [expandedLine, setExpandedLine] = useState<string | null>(null);

  const gross = route.grossSaleValuePaise;
  const sellerCost = route.totalSellerBorneCostPaise;
  const netRealization = route.netRealizationPaise;

  return (
    <section
      aria-label="Seller cost breakdown"
      className={cn(
        "rounded-panel border border-border bg-surface",
        className,
      )}
    >
      <div className="border-b border-border px-5 py-4">
        <h2 className="type-section text-ink">Seller borne costs</h2>
        <p className="mt-1 max-w-[72ch] text-[13px] leading-[18px] text-muted">
          Gross sale value minus seller borne costs equals net realization.
          Buyer borne charges are excluded from seller net realization.
        </p>
      </div>

      <div className="p-5">
        <div className="rounded-panel border border-border bg-action-tint p-4 mb-6">
          <p className="text-[13px] leading-[18px] text-ink">
            Gross sale value{" "}
            <span className="tnum font-medium">{rupees(gross)}</span>{" "}
            − seller borne costs{" "}
            <span className="tnum font-medium">{rupees(sellerCost)}</span>{" "}
            = farmer net realization{" "}
            <span className="tnum font-medium">{rupees(netRealization)}</span>
          </p>
          <p className="mt-1 text-[12px] leading-4 text-muted">
            Buyer borne costs are excluded from this subtraction.
          </p>
        </div>

        <div className="space-y-4">
          <h3 className="type-meta text-muted">Cost line detail</h3>
          {sellerLines.length === 0 ? (
            <p className="text-[13px] leading-[18px] text-muted">
              No seller borne cost lines apply to this route.
            </p>
          ) : (
            <table className="w-full text-[13px] leading-[18px]">
              <caption>Seller borne cost lines</caption>
              <thead>
                <tr className="border-b border-border text-left">
                  <th
                    scope="col"
                    className="pb-2 pr-3 text-muted"
                  >
                    Cost line
                  </th>
                  <th scope="col" className="pb-2 pr-3 text-right text-muted">
                    Amount
                  </th>
                  <th scope="col" className="pb-2 pr-3 text-right text-muted">
                    Evidence
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {sellerLines.map((line) => {
                  const isExpanded = expandedLine === line.assumptionId;
                  return (
                    <tr
                      key={`${line.assumptionId}-${line.category}`}
                      className="cursor-pointer hover:bg-subtle-surface transition-colors"
                      onClick={() =>
                        setExpandedLine(
                          isExpanded ? null : line.assumptionId,
                        )
                      }
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setExpandedLine(
                            isExpanded ? null : line.assumptionId,
                          );
                        }
                      }}
                    >
                      <td className="min-w-0">
                        <p className="text-[13px] leading-[18px] text-ink">
                          {productLabel(line)}
                        </p>
                        <p className="text-[12px] leading-4 text-muted">
                          {evidenceBadge(line.evidenceKind)}
                        </p>
                      </td>
                      <td className="flex items-baseline gap-2">
                        <span className="tnum text-[12px] text-ink">
                          {rupees(line.amountPaise)}
                        </span>
                      </td>
                      <td className="w-[40px]">
                        <button
                          className="h-6 w-6 rounded-full border border-border bg-surface flex items-center justify-center"
                          aria-label={
                            isExpanded
                              ? "Collapse evidence"
                              : "Expand evidence"
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedLine(
                              isExpanded ? null : line.assumptionId,
                            );
                          }}
                        >
                          {isExpanded ? "−" : "+"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {sellerLines.map((line) => {
          if (expandedLine !== line.assumptionId) return null;
          const assumption = getAssumptionMetadata(line.assumptionId);
          return (
            <EvidencePanel
              key={line.assumptionId}
              line={line}
              assumption={assumption}
              onClose={() => setExpandedLine(null)}
            />
          );
        })}
      </div>
    </section>
  );
}
