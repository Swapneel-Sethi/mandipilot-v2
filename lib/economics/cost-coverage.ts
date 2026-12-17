import type { RouteResult } from "./route.ts";

/** Honest coverage for a guided sale on arrival. Unknown is not a zero-price quote. */
export type CostCoverageItem = {
  id: string;
  label: string;
  status: "estimated" | "partial" | "not_estimated" | "not_deducted";
  note: string;
  amountPaise?: number;
};

export function guidedCostCoverage(route: RouteResult): CostCoverageItem[] {
  const seller = (ids: string[]) => route.costLines.filter(line => line.deductedFromSellerNet && ids.includes(line.chargeType)).reduce((sum, line) => sum + line.amountPaise, 0);
  const has = (ids: string[]) => route.costLines.some(line => line.deductedFromSellerNet && ids.includes(line.chargeType));
  const handling = ["hamali", "unloading", "handling"];
  const weighing = ["weighing"];
  const freight = ["freight"];
  const packaging = ["packing_material"];
  return [
    { id: "commission", label: "Commission / adat", status: "not_deducted", note: "Model treats it as buyer-borne; published sources conflict on payer. Actual deductions may differ." },
    { id: "hamali", label: "Market handling / hamali", status: has(handling) ? "estimated" : "not_estimated", note: "Market schedule or historical combined labour proxy; overlap with weighing is possible.", ...(has(handling) ? { amountPaise: seller(handling) } : {}) },
    { id: "weighing", label: "Weighing / measuring", status: has(weighing) ? "partial" : "not_estimated", note: "Estimated where available. Fallback may be reduced for overlap with handling.", ...(has(weighing) ? { amountPaise: seller(weighing) } : {}) },
    { id: "bags", label: "Bags / packing material", status: has(packaging) ? "estimated" : "not_estimated", note: has(packaging) ? "Onion: prorated material-only proxy from a 2025 storage study, not a current local quote. Bags may not be needed or may be reused." : "No suitable commodity-specific packing rate is available.", ...(has(packaging) ? { amountPaise: seller(packaging) } : {}) },
    { id: "stitching", label: "Stitching and bagging labour", status: "not_estimated", note: "No distinct reliable rate; do not assume this is free." },
    { id: "cleaning", label: "Cleaning and sorting", status: "not_estimated", note: "Service, payer and rate are unknown." },
    { id: "grading", label: "Grading", status: "not_estimated", note: "Service, payer and rate are unknown; may overlap sorting." },
    { id: "first_mile", label: "First-mile carting", status: "not_estimated", note: "Actual farm location and first-mile arrangements are unknown; not separately included." },
    { id: "farm_loading", label: "Loading at farm", status: "not_estimated", note: "Separate farm-loading rate and overlap with handling are unknown." },
    { id: "freight", label: "Freight to market", status: has(freight) ? "estimated" : "not_estimated", note: "National benchmark applied to estimated distance, not a local vehicle quote; actual farm-to-market road route is unknown.", ...(has(freight) ? { amountPaise: seller(freight) } : {}) },
    { id: "storage", label: "Godown / holding rent", status: "not_estimated", note: "Guided comparison assumes sale on arrival; actual storage duration and rate are unknown." },
    { id: "transit_loss", label: "Transit shrinkage", status: "not_estimated", note: "No route- and commodity-specific loss rate; total post-harvest loss is not a transit-only estimate." },
    { id: "market_fee", label: "Market fee", status: "not_deducted", note: "Model assigns fee to the buyer; actual levy and payer can vary." },
    { id: "payment_delay", label: "Payment-delay interest", status: "not_estimated", note: "Payment date and financing terms are unknown." },
    { id: "cash_deduction", label: "Cash / spot-payment deduction", status: "not_estimated", note: "Payment method and any deduction are unknown." },
    { id: "brokerage", label: "Brokerage / dalali", status: "not_estimated", note: "Incidence and overlap with commission are unknown." },
    { id: "other_yard", label: "Other yard charges / allowances", status: "not_estimated", note: "Local charges and incidence are unknown and may overlap existing items." },
    { id: "tax", label: "TDS / TCS", status: "not_estimated", note: "Applicability depends on transaction and tax details; withholding may be a tax credit rather than a selling cost." },
  ];
}
