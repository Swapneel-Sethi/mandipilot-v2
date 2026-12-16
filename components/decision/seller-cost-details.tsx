import { displayableSellerCostWarnings, safeSourceUrl, type SellerCostDetailsData } from "../../lib/economics/seller-cost-details.ts";
import { formatPaiseAsRupees } from "../../lib/format-money";
import { ChargeSourceLookup } from "./charge-source-lookup";
import { assumptionRegistry } from "../../lib/economics/assumptions";

function readable(value: string): string {
  return value.replace(/[_-]+/g, " ");
}

export function SellerCostDetails({
  route,
  marketName,
}: {
  route: SellerCostDetailsData;
  marketName: string;
}) {
  const lines = route.costLines.filter((line) => line.deductedFromSellerNet);
  const lineTotal = lines.reduce((total, line) => total + line.amountPaise, 0);
  // Old artifacts contain a generic Lasalgaon assumption description in these
  // warnings even for other destinations. Do not display it as a market fact.
  const otherWarnings = displayableSellerCostWarnings(route.warnings);
  const hasUncertainCommission = route.costLines.some(line =>
    line.category === "commission" && !line.deductedFromSellerNet && /seller incidence/i.test(line.basis),
  );
  const hasCommissionWarning = otherWarnings.some(warning => warning.startsWith("Commission payer is uncertain:"));
  const canResearch = route.unresolvedSellerChargeTypes.length > 0 &&
    typeof route.destination?.id === "string" && typeof route.commodity?.id === "string" &&
    Number.isSafeInteger(route.quantity?.requestedKg) && (route.quantity?.requestedKg ?? 0) > 0 &&
    Number.isSafeInteger(route.grossSaleValuePaise) && (route.grossSaleValuePaise ?? -1) >= 0 &&
    Number.isSafeInteger(route.netRealizationPaise);
  return (
    <details className="mt-1 text-left text-[12px] leading-[18px] text-ink-soft">
      <summary className="cursor-pointer font-medium text-action-strong hover:underline">
        View seller cost breakdown <span className="sr-only">for {marketName}</span>{route.unresolvedSellerChargeTypes.length > 0 ? <span className="ml-1 text-muted">· incomplete</span> : null}
      </summary>
      <div className="mt-2 min-w-[240px] max-w-[420px] rounded-control border border-border bg-surface p-3">
        {lineTotal !== route.totalSellerBorneCostPaise ? (
          <p role="alert">Breakdown unavailable: the cost lines do not match the displayed total.</p>
        ) : (
          <>
            {lines.length === 0 ? (
              <p>No quantified seller cost lines were included.</p>
            ) : (
              <ul className="space-y-3">
                {lines.map((line, index) => {
                  const assumption = assumptionRegistry.assumptions.find(item => item.id === line.assumptionId);
                  const official = line.source === "market_schedule" || line.source === "statewide_rule";
                  const sourceUrl = line.sourceUrl ?? assumption?.sourceUrl;
                  const sourceTitle = line.sourceTitle ?? assumption?.sourceTitle;
                  return (
                    <li key={`${line.assumptionId}-${line.category}-${index}`}>
                      <div className="flex justify-between gap-3 font-medium text-ink">
                        <span>{line.label}</span>
                        <span className="tnum whitespace-nowrap">₹{formatPaiseAsRupees(line.amountPaise)} <span className="text-[11px] text-muted">{official ? "Official" : "Estimated"}</span></span>
                      </div>
                      <p className="mt-0.5 break-words">Calculation: {line.basis}</p>
                      {safeSourceUrl(sourceUrl) ? <a className="break-words text-action-strong hover:underline" href={sourceUrl} target="_blank" rel="noreferrer">Source: {sourceTitle ?? "View source"}</a> : <span className="text-muted">Source details not recorded for this line.</span>}
                      {line.source === "model_assumption" && assumption ? <p className="text-muted">{assumption.limitations}</p> : null}
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="mt-3 flex justify-between gap-3 border-t border-border pt-2 font-medium text-ink">
              <span>Total included</span>
              <span className="tnum whitespace-nowrap">₹{formatPaiseAsRupees(route.totalSellerBorneCostPaise)}</span>
            </p>
          </>
        )}
        {route.unresolvedSellerChargeTypes.length > 0 ? (
          <p className="mt-2 text-muted">
            Not quantified (not assumed zero): {route.unresolvedSellerChargeTypes.map(readable).join(", ")}.
          </p>
        ) : null}
        {route.unresolvedSellerChargeTypes.length > 0 ? (
          <p className="mt-2 text-muted">The comparison has no verified rates for these charges at {marketName}; the included total and net may therefore be incomplete.</p>
        ) : null}
        {hasUncertainCommission && !hasCommissionWarning ? (
          <p className="mt-2 text-muted">Commission payer is uncertain: the cited schedule describes a seller charge, but it is not included in this estimate. Confirm the actual payer and rate with the market.</p>
        ) : null}
        {otherWarnings.length > 0 ? (
          <ul className="mt-2 space-y-1 text-muted">
            {otherWarnings.map((warning, index) => <li key={index}>{warning}</li>)}
          </ul>
        ) : null}
        <p className="mt-2 text-muted">Estimated amounts are not quotes.</p>
        {canResearch && route.destination && route.commodity && route.quantity && route.grossSaleValuePaise !== undefined && route.netRealizationPaise !== undefined ? (
          <div className="mt-3 border-t border-border pt-3">
            <ChargeSourceLookup marketId={route.destination.id} marketName={marketName} commodityId={route.commodity.id} quantityKg={route.quantity.requestedKg} grossSaleValuePaise={route.grossSaleValuePaise} baselineNetPaise={route.netRealizationPaise} unresolvedSellerChargeTypes={route.unresolvedSellerChargeTypes} />
          </div>
        ) : null}
      </div>
    </details>
  );
}
