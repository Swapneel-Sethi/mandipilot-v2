import type { RouteResult } from "../economics/route.ts";
import taxonomy from "../../data/commodity-taxonomy.json" with { type: "json" };

/**
 * Separate, illustrative stress estimate. Never mutate the verified baseline or
 * imply that these cross-commodity studies are local quotes. Quantities and
 * money are integer kg / paise and each monetary operation rounds half-up.
 */
export const EXPANDED_ESTIMATE_VERSION = "1.0.0" as const;
export type ExpandedCostItem = {
  id: string;
  label: string;
  treatment: "included" | "included_in_other" | "conditional" | "buyer_borne" | "unknown";
  amountPaise: number | null;
  note: string;
  sourceUrl?: string;
};

const RBI = "https://www.rbi.org.in/scripts/BS_ViewBulletin.aspx?Id=18527";
const CAPSICUM = "https://www.hortijournal.com/article/view/369/7-8-10";
const FARM_LOAD = "https://ndpublisher.in/admin/issues/EAv67n3z3.pdf";
const OTHER = "https://www.plantarchives.org/article/13-%20Production,%20Processing,%20and%20Marketing%20of%20Sorghum%20in%20India%2069-75%20(Sp-15).pdf";
const LOSS = "https://eparlib.sansad.in/bitstream/123456789/2984698/1/AU1773_tyKJYF.pdf";
const FCI = "https://icrier.org/pdf/Policy_Brief_20.pdf";
const CASH = "https://www.financialexpress.com/policy/economy-why-apmc-reforms-not-helping-farmers-1813937/";
const RENT = "https://mswarehousing.com/MSwhs/tariff-b/";
const PAY = "https://indianexpress.com/article/cities/mumbai/maharashtra-long-road-ahead-farmers-experts-cautious-hopeful-about-farm-produce-marketing-reforms-6462501/";
const LAW = "https://indiankanoon.org/doc/108065462/";
const TAX = "https://www.incometax.gov.in/iec/foportal/help/all-topics/e-filing-services/tds-compliance";

function roundedProduct(value: number, multiplier: number, divisor: number): number {
  const n = BigInt(value) * BigInt(multiplier);
  const result = (n + BigInt(Math.floor(divisor / 2))) / BigInt(divisor);
  const amount = Number(result);
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error("Expanded estimate arithmetic overflow");
  return amount;
}
const perQtl = (kg: number, paisePerQtl: number) => roundedProduct(kg, paisePerQtl, 100);
const bps = (paise: number, rate: number) => roundedProduct(paise, rate, 10_000);
const perishable = new Set<string>([...taxonomy.taxonomy.fruit, ...taxonomy.taxonomy.vegetable]);

export function expandedEstimate(route: RouteResult, canonicalCommodityId: string) {
  const qty = route.quantity.requestedKg;
  const total = (types: string[]) => route.costLines.filter(line => line.deductedFromSellerNet && types.includes(line.chargeType)).reduce((sum, line) => sum + line.amountPaise, 0);
  const handling = total(["hamali", "unloading", "handling"]);
  const weighing = total(["weighing"]);
  const freight = total(["freight"]);
  const existingPackaging = total(["packing_material"]);
  const existingPacking = route.costLines.some(line => line.deductedFromSellerNet && line.chargeType === "packing_material");

  // RBI survey: average packing ₹0.50/kg. This is a mixed-commodity,
  // multi-state aggregate, assumed to include bagging/stitching. It replaces,
  // rather than stacks on top of, any packing already in the baseline.
  const packing = existingPacking ? 0 : perQtl(qty, 5_000);
  // Pune colour-capsicum sample's ₹31/qtl grading is extrapolated as a
  // *combined* sorting/cleaning/quality grading placeholder, never three fees.
  const grading = perQtl(qty, 3_100);
  // A Karnataka maize producer study reports loading ₹14/qtl. Market handling
  // may overlap farm loading, so only the excess over included handling is used.
  const farmLoading = Math.max(0, perQtl(qty, 1_400) - handling);
  // One Solapur sorghum sample lists other costs ₹8.23/qtl; categories unknown.
  const miscellaneous = perQtl(qty, 823);
  // Do not treat a full-chain harvest-loss figure as transit. Non-perishables
  // other than wheat/rice are unknown, not assumed to follow the FCI figure.
  const name = route.commodity.name.trim().toLowerCase();
  const lossRate = perishable.has(canonicalCommodityId) ? 50 : ["rice", "wheat"].includes(name) ? 22 : null;
  const transitLoss = lossRate === null ? 0 : bps(route.grossSaleValuePaise, lossRate);
  const additions = packing + grading + farmLoading + miscellaneous + transitLoss;
  const planningNet = route.netRealizationPaise - additions;
  if (!Number.isSafeInteger(additions) || !Number.isSafeInteger(planningNet)) throw new Error("Expanded estimate arithmetic overflow");
  const delay = planningNet > 0 ? roundedProduct(planningNet, 12 * 7, 100 * 365) : 0;
  const cash = planningNet > 0 ? bps(planningNet, 250) : 0;
  const storage = perQtl(qty, 1_640);
  const buyerTotal = (id: string) => route.costLines.filter(line => !line.deductedFromSellerNet && line.chargeType === id).reduce((sum, line) => sum + line.amountPaise, 0);
  const reference = (id: string) => route.costLines.find(line => line.deductedFromSellerNet && line.chargeType === id)?.sourceUrl;
  const items: ExpandedCostItem[] = [
    { id: "commission", label: "Commission / adat", treatment: "buyer_borne", amountPaise: buyerTotal("commission"), note: "Baseline buyer-side estimate, if available. Maharashtra law assigns commission to the buyer. The older Lasalgaon schedule and on-ground reports conflict; actual deductions can differ.", sourceUrl: LAW },
    { id: "hamali", label: "Hamali / market handling", treatment: "included", amountPaise: handling, note: "Already included in the baseline, using a market schedule or an older combined-labour proxy.", sourceUrl: reference("hamali") },
    { id: "weighing", label: "Weighing / measuring", treatment: "included", amountPaise: weighing, note: "Baseline estimate; fallback may overlap handling and has been reduced to avoid counting it twice.", sourceUrl: reference("weighing") },
    { id: "bags", label: "Bags / packing material", treatment: "included", amountPaise: existingPacking ? existingPackaging : packing, note: existingPacking ? "Existing onion bag-material proxy is retained; no additional generic packing is charged." : "RBI's older all-India mixed-crop average of ₹50/quintal for packing, extrapolated to this commodity; material and packing labour are not separable.", sourceUrl: existingPacking ? reference("packing_material") : RBI },
    { id: "stitching", label: "Stitching / bagging labour", treatment: "included_in_other", amountPaise: null, note: existingPacking ? "No separate sewing charge: market handling may overlap and there is no reliable seller-specific rate. Onion bag proxy covers material only." : "Assumed within the combined RBI packing proxy; not charged again. Actual coverage is uncertain.", sourceUrl: RBI },
    { id: "cleaning", label: "Cleaning / sorting", treatment: "included_in_other", amountPaise: null, note: "Assumed in the combined grading/sorting proxy; no second charge. Actual service and overlap are unknown.", sourceUrl: CAPSICUM },
    { id: "grading", label: "Grading / sorting proxy", treatment: "included", amountPaise: grading, note: "₹31/quintal from one Pune colour-capsicum sample, extrapolated to other crops; no current local quote. Cleaning is assumed within this single proxy.", sourceUrl: CAPSICUM },
    { id: "first_mile", label: "First-mile carting", treatment: "included_in_other", amountPaise: null, note: "Freight is intended as the whole farm-to-market leg, so first mile is not charged again. The district reference is not the actual farm; first-mile distance/cost is unknown." },
    { id: "farm_loading", label: "Farm loading", treatment: "included", amountPaise: farmLoading, note: "₹14/quintal Karnataka maize loading proxy less baseline handling, floored at zero to limit double counting; actual farm loading may be different.", sourceUrl: FARM_LOAD },
    { id: "freight", label: "Freight to mandi", treatment: "included", amountPaise: freight, note: "Already in baseline: national tonne-km rate and approximate distance, not a road quote.", sourceUrl: reference("freight") },
    { id: "storage", label: "Storage / holding rent", treatment: "conditional", amountPaise: storage, note: "Alternative only: one month at an older dry-warehouse bajari rate of ₹16.40/quintal. Not subtracted: the default assumes sale on arrival; actual duration and cold-storage rates are unknown.", sourceUrl: RENT },
    { id: "transit_loss", label: "Transit shrinkage risk", treatment: lossRate === null ? "unknown" : "included", amountPaise: lossRate === null ? null : transitLoss, note: lossRate === 50 ? "Illustrative 0.5% of gross within the NABCONS farm-level transport ranges (fruits 0.27–1.41%, vegetables 0.11–0.85%); not a crop- or route-specific loss. Quantity and payment fees are not recalculated." : lossRate === 22 ? "Illustrative 0.22% of gross from FCI wheat/rice distribution, not a farm-to-mandi observation. Quantity and payment fees are not recalculated." : "No suitable transit benchmark for this commodity; not assumed zero in reality.", sourceUrl: lossRate === 50 ? LOSS : lossRate === 22 ? FCI : undefined },
    { id: "market_fee", label: "Market fee", treatment: "buyer_borne", amountPaise: buyerTotal("market_fee"), note: "Baseline buyer-side estimate, if available. The baseline assigns this fee to the purchaser; not deducted from seller net. Actual practice may differ.", sourceUrl: LAW },
    { id: "payment_delay", label: "Payment-delay interest", treatment: "conditional", amountPaise: delay, note: "Alternative only: illustrative 7-day delay at a modelled 12% annual opportunity cost on positive planning net. Not a known delay, loan rate, or mandatory charge.", sourceUrl: PAY },
    { id: "cash_deduction", label: "Cash / spot payment deduction", treatment: "conditional", amountPaise: cash, note: "Alternative only: 2.5% of positive planning net, based on a 2020 report of deductions in some markets; neither a universal rate nor proof of a deduction here. Not added to delayed-payment interest.", sourceUrl: CASH },
    { id: "brokerage", label: "Brokerage / dalali", treatment: "conditional", amountPaise: bps(route.grossSaleValuePaise, 130), note: "Alternative only: RBI’s 2018 sample average farmer commission of 1.3% of sale value, used as a brokerage proxy if separately charged to the seller. It can be the same charge as adat, not an extra fee; not deducted.", sourceUrl: RBI },
    { id: "other_yard", label: "Other yard / miscellaneous costs", treatment: "included", amountPaise: miscellaneous, note: "₹8.23/quintal from one Solapur sorghum sample, extrapolated as an uncertain miscellaneous-cost proxy; actual scope and overlap are unknown.", sourceUrl: OTHER },
    { id: "tax", label: "TDS / TCS", treatment: "unknown", amountPaise: null, note: "Depends on taxpayer and transaction details not provided. Withholding can be a tax credit, not a permanent selling cost; no universal rate is assumed.", sourceUrl: TAX },
  ];
  return { version: EXPANDED_ESTIMATE_VERSION, baselineNetPaise: route.netRealizationPaise, additionalCostPaise: additions, planningNetPaise: planningNet, items };
}

/** Same deterministic ordering is used in guided results and the report. */
export function expandedEstimates(routes: readonly RouteResult[], canonicalIds: ReadonlyMap<string, string>) {
  return routes.map(route => ({
    destinationMarketId: route.destination.id,
    ...expandedEstimate(route, canonicalIds.get(route.commodity.id) ?? route.commodity.id),
  })).sort((a, b) => b.planningNetPaise - a.planningNetPaise || a.destinationMarketId.localeCompare(b.destinationMarketId));
}
export type ExpandedEstimate = ReturnType<typeof expandedEstimates>[number];
