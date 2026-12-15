import type { SellerCostDetailsData } from "../../lib/economics/seller-cost-details.ts";
import { formatPaiseAsRupees } from "../../lib/format-money";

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
  return (
    <details className="mt-1 text-left text-[12px] leading-[18px] text-ink-soft">
      <summary className="cursor-pointer font-medium text-action-strong hover:underline">
        View seller cost breakdown <span className="sr-only">for {marketName}</span>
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
                {lines.map((line, index) => (
                  <li key={`${line.assumptionId}-${line.category}-${index}`}>
                    <div className="flex justify-between gap-3 font-medium text-ink">
                      <span>{line.label}</span>
                      <span className="tnum whitespace-nowrap">₹{formatPaiseAsRupees(line.amountPaise)}</span>
                    </div>
                    <p className="mt-0.5 break-words">Calculation: {line.basis}</p>
                    <p className="text-muted">{readable(line.evidenceKind)} · {readable(line.source)}</p>
                  </li>
                ))}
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
        {route.warnings.length > 0 ? (
          <ul className="mt-2 space-y-1 text-muted">
            {route.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
          </ul>
        ) : null}
        <p className="mt-2 text-muted">Buyer-borne charges are excluded from this seller total. Amounts are estimates, not quotes.</p>
      </div>
    </details>
  );
}
