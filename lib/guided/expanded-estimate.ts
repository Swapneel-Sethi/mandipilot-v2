import type { RouteResult } from "../economics/route.ts";

/** An explicit all-12-seller-pays scenario, not a statement of actual charges. */
export const EXPANDED_ESTIMATE_VERSION = "2.0.0" as const;
export type ExpandedCostItem = {
  id: string;
  label: string;
  treatment: "included";
  amountPaise: number;
  note: string;
  sourceUrl?: string;
};

const RBI = "https://www.rbi.org.in/scripts/BS_ViewBulletin.aspx?Id=18527";
const CAPSICUM = "https://www.hortijournal.com/article/view/369/7-8-10";
const FARM_LOAD = "https://ndpublisher.in/admin/issues/EAv67n3z3.pdf";
const JUTE = "https://www.indiamart.com/proddetail/50-kgs-jute-gunny-bags-20574115130.html";
const ONION = "https://www.extensionjournal.com/article/view/1865/8-4-119";
const OTHER = "https://www.plantarchives.org/article/13-%20Production,%20Processing,%20and%20Marketing%20of%20Sorghum%20in%20India%2069-75%20(Sp-15).pdf";
const RENT = "https://mswarehousing.com/MSwhs/tariff-b/";
const LAW = "https://indiankanoon.org/doc/108065462/";

function roundedProduct(value: number, multiplier: number, divisor: number): number {
  const n = BigInt(value) * BigInt(multiplier);
  const amount = Number((n + BigInt(Math.floor(divisor / 2))) / BigInt(divisor));
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error("Seller estimate arithmetic overflow");
  return amount;
}
const perQtl = (kg: number, paisePerQtl: number) => roundedProduct(kg, paisePerQtl, 100);
const bps = (paise: number, rate: number) => roundedProduct(paise, rate, 10_000);

export function expandedEstimate(route: RouteResult) {
  const qty = route.quantity.requestedKg;
  const sellerLines = (types: string[]) => route.costLines.filter(line => line.deductedFromSellerNet && types.includes(line.chargeType));
  const sum = (lines: readonly { amountPaise: number }[]) => lines.reduce((total, line) => total + line.amountPaise, 0);
  const buyerLine = (type: string) => route.costLines.find(line => !line.deductedFromSellerNet && line.chargeType === type);
  const handlingLines = sellerLines(["hamali", "unloading", "handling"]);
  const weighingLines = sellerLines(["weighing"]);
  const freightLines = sellerLines(["freight"]);
  const commission = buyerLine("commission");
  const fee = buyerLine("market_fee");

  // These items replace the old baseline seller total, not supplement it.
  // Commission and brokerage are intentionally assumed separate; real-world
  // overlap and seller liability are not inferable from the three inputs.
  const items: ExpandedCostItem[] = [
    { id: "commission", label: "Commission / adat", treatment: "included", amountPaise: commission?.amountPaise ?? bps(route.grossSaleValuePaise, 130), note: "Assumed seller-paid in this scenario, using the baseline buyer commission proxy where available, otherwise RBI's 1.3% survey average. Maharashtra law generally assigns commission to the buyer; actual payer and rate must be checked. Assumed distinct from brokerage below.", sourceUrl: commission?.sourceUrl ?? RBI },
    { id: "hamali", label: "Hamali / yard handling", treatment: "included", amountPaise: sum(handlingLines), note: "Market handling schedule or historical combined-labour proxy. Assumed to cover yard handling, separately from farm loading.", sourceUrl: handlingLines[0]?.sourceUrl },
    { id: "weighing", label: "Weighing / measuring", treatment: "included", amountPaise: sum(weighingLines), note: "Market schedule or fallback amount after its overlap adjustment against handling; may be zero where assumed included in hamali.", sourceUrl: weighingLines[0]?.sourceUrl },
    { id: "bags", label: "Gunny bags / packing material", treatment: "included", amountPaise: roundedProduct(qty, 5_700, 50), note: "₹57 per 50 kg jute bag from a Kolkata supplier listing, prorated by weight, not rounded up to whole bags. Assumed for every crop; actual bag type, reuse, local price, tax and delivery can differ.", sourceUrl: JUTE },
    { id: "grading", label: "Grading", treatment: "included", amountPaise: perQtl(qty, 3_100), note: "₹31/quintal from a Pune colour-capsicum study, extrapolated to this crop; not a local quote.", sourceUrl: CAPSICUM },
    { id: "first_mile", label: "First-mile carting", treatment: "included", amountPaise: perQtl(qty, 1_500), note: "₹15/quintal local-transport proxy from a western Maharashtra onion-storage sample, extrapolated as a separate farm-to-road-head leg. District-reference-to-mandi freight below is treated as a different leg; actual route and overlap are unknown.", sourceUrl: ONION },
    { id: "farm_loading", label: "Loading at farm", treatment: "included", amountPaise: perQtl(qty, 1_400), note: "₹14/quintal from a Karnataka maize study, extrapolated; assumed separate from yard handling. Actual services may overlap.", sourceUrl: FARM_LOAD },
    { id: "freight", label: "Freight to mandi", treatment: "included", amountPaise: sum(freightLines), note: "National tonne-km benchmark applied to approximate district-reference-to-mandi distance; not a road quote. A 0 km reference can yield ₹0 despite real travel.", sourceUrl: freightLines[0]?.sourceUrl },
    { id: "storage", label: "Godown / holding rent", treatment: "included", amountPaise: roundedProduct(qty, 1_640, 3_000), note: "Assumes one day at an older ₹16.40/quintal/month dry Bajari warehouse proxy, prorated over 30 days. Actual holding, minimum billing and cold-storage rates can differ.", sourceUrl: RENT },
    { id: "market_fee", label: "Market fee", treatment: "included", amountPaise: fee?.amountPaise ?? bps(route.grossSaleValuePaise, 75), note: "Assumed seller-paid using the market-fee proxy (fallback 0.75%). Maharashtra law generally assigns this fee to the buyer; this is a conservative seller-pays scenario, not a legal or market-specific determination.", sourceUrl: fee?.sourceUrl ?? LAW },
    { id: "brokerage", label: "Dalali / brokerage", treatment: "included", amountPaise: bps(route.grossSaleValuePaise, 130), note: "Assumed extra seller-paid brokerage at RBI's 1.3% sample-average farmer commission proxy. It may be the same fee as adat in practice; counting both can overestimate costs.", sourceUrl: RBI },
    { id: "other_yard", label: "Other yard charges / trade allowances", treatment: "included", amountPaise: perQtl(qty, 823), note: "₹8.23/quintal miscellaneous cost from a Solapur sorghum sample, extrapolated. Actual contents, overlap and applicability are unknown.", sourceUrl: OTHER },
  ];
  const totalSellerCostsPaise = sum(items);
  const planningNetPaise = route.grossSaleValuePaise - totalSellerCostsPaise;
  if (!Number.isSafeInteger(totalSellerCostsPaise) || !Number.isSafeInteger(planningNetPaise)) throw new Error("Seller estimate arithmetic overflow");
  return { version: EXPANDED_ESTIMATE_VERSION, totalSellerCostsPaise, planningNetPaise, items };
}

/** Same deterministic ordering in guided results and report. */
export function expandedEstimates(routes: readonly RouteResult[]) {
  return routes.map(route => ({ destinationMarketId: route.destination.id, ...expandedEstimate(route) }))
    .sort((a, b) => b.planningNetPaise - a.planningNetPaise || a.destinationMarketId.localeCompare(b.destinationMarketId));
}
export type ExpandedEstimate = ReturnType<typeof expandedEstimates>[number];
