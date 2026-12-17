import type { RouteResult } from "../economics/route.ts";

/** Planning estimate: buyer-side fees and potentially duplicate brokerage are not deducted. */
export const EXPANDED_ESTIMATE_VERSION = "3.0.0" as const;
export type ExpandedCostItem = {
  id: string;
  label: string;
  treatment: "included" | "not_deducted";
  amountPaise: number;
  note: string;
  sourceUrl?: string;
};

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

export function expandedEstimate(route: RouteResult) {
  const qty = route.quantity.requestedKg;
  const sellerLines = (types: string[]) => route.costLines.filter(line => line.deductedFromSellerNet && types.includes(line.chargeType));
  const sum = (lines: readonly { amountPaise: number }[]) => lines.reduce((total, line) => total + line.amountPaise, 0);
  const handlingLines = sellerLines(["hamali", "unloading", "handling"]);
  const weighingLines = sellerLines(["weighing"]);
  const freightLines = sellerLines(["freight"]);

  // These items replace the old baseline seller total, not supplement it.
  // Section 31 describes commission and market fees as buyer-side. Brokerage
  // is not added without evidence that it is a distinct seller-paid service.
  const items: ExpandedCostItem[] = [
    { id: "commission", label: "Commission / adat", treatment: "not_deducted", amountPaise: 0, note: "Not deducted from farmer net: Maharashtra APMC Act section 31 describes commission charged from the buyer. Older market schedules may state a different payer; confirm the transaction locally.", sourceUrl: LAW },
    { id: "hamali", label: "Hamali / yard handling", treatment: "included", amountPaise: sum(handlingLines), note: "Market handling schedule or historical combined-labour proxy. Assumed to cover yard handling, separately from farm loading.", sourceUrl: handlingLines[0]?.sourceUrl },
    { id: "weighing", label: "Weighing / measuring", treatment: "included", amountPaise: sum(weighingLines), note: "Market schedule or fallback amount after its overlap adjustment against handling; may be zero where assumed included in hamali.", sourceUrl: weighingLines[0]?.sourceUrl },
    { id: "bags", label: "Gunny bags / packing material", treatment: "included", amountPaise: roundedProduct(qty, 5_700, 50), note: "₹57 per 50 kg jute bag from a Kolkata supplier listing, prorated by weight, not rounded up to whole bags. Assumed for every crop; actual bag type, reuse, local price, tax and delivery can differ.", sourceUrl: JUTE },
    { id: "grading", label: "Grading", treatment: "included", amountPaise: perQtl(qty, 3_100), note: "₹31/quintal from a Pune colour-capsicum study, extrapolated to this crop; not a local quote.", sourceUrl: CAPSICUM },
    { id: "first_mile", label: "First-mile carting", treatment: "included", amountPaise: perQtl(qty, 1_500), note: "₹15/quintal local-transport proxy from a western Maharashtra onion-storage sample, extrapolated as a separate farm-to-road-head leg. District-reference-to-mandi freight below is treated as a different leg; actual route and overlap are unknown.", sourceUrl: ONION },
    { id: "farm_loading", label: "Loading at farm", treatment: "included", amountPaise: perQtl(qty, 1_400), note: "₹14/quintal from a Karnataka maize study, extrapolated; assumed separate from yard handling. Actual services may overlap.", sourceUrl: FARM_LOAD },
    { id: "freight", label: "Freight to mandi", treatment: "included", amountPaise: sum(freightLines), note: "National tonne-km benchmark applied to approximate district-reference-to-mandi distance; not a road quote. A 0 km reference can yield ₹0 despite real travel.", sourceUrl: freightLines[0]?.sourceUrl },
    { id: "storage", label: "Godown / holding rent", treatment: "included", amountPaise: roundedProduct(qty, 1_640, 3_000), note: "Assumes one day at an older ₹16.40/quintal/month dry Bajari warehouse proxy, prorated over 30 days. Actual holding, minimum billing and cold-storage rates can differ.", sourceUrl: RENT },
    { id: "market_fee", label: "Market fee", treatment: "not_deducted", amountPaise: 0, note: "Not deducted from farmer net: Maharashtra APMC Act section 31 provides for market fees on purchasers. Actual exemptions and transaction arrangements should be checked.", sourceUrl: LAW },
    { id: "brokerage", label: "Dalali / brokerage", treatment: "not_deducted", amountPaise: 0, note: "Not separately deducted: brokerage can overlap commission, and a distinct seller-paid charge is not established by the available inputs. A separate charge may still apply in an actual transaction; check the sale slip.", sourceUrl: LAW },
    { id: "other_yard", label: "Other yard charges / trade allowances", treatment: "included", amountPaise: perQtl(qty, 823), note: "₹8.23/quintal miscellaneous cost from a Solapur sorghum sample, extrapolated. Actual contents, overlap and applicability are unknown.", sourceUrl: OTHER },
  ];
  const totalSellerCostsPaise = sum(items.filter(item => item.treatment === "included"));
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
