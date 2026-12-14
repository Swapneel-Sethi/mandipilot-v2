import marketChargesJson from "../../data/market-charges.json" with {
  type: "json",
};
import commodityTaxonomyJson from "../../data/commodity-taxonomy.json" with {
  type: "json",
};
import { z } from "zod";

export const MARKET_CHARGES_SCHEMA_VERSION = "1.0.0" as const;

const nonEmptyString = z.string().min(1).max(1000);

export const COMMODITY_GROUPS = [
  "foodgrains",
  "onion_betel_leaves",
  "pomegranate",
  "vegetables_grapes_tomato",
  "market_wide",
] as const;

export type CommodityGroup = (typeof COMMODITY_GROUPS)[number];

const MarketChargeSchema = z.strictObject({
  assumptionId: z.string().min(1),
  label: nonEmptyString,
  category: z.enum([
    "freight",
    "statutory_fee",
    "commission",
    "labour",
    "storage",
    "loss",
    "other",
  ]),
  value: z.int().nonnegative(),
  unit: z.enum([
    "basis_points",
    "paise_per_quintal",
    "paise_per_quintal_per_month",
    "paise_per_tonne_km",
  ]),
  basis: z.enum(["sale_value"]).optional(),
  costBearer: z.enum(["farmer_seller", "buyer_trader", "not_applicable"]),
  farmerNetEffect: z.enum(["deduct", "no_deduction", "not_applicable"]),
  evidenceKind: z.enum([
    "statutory",
    "official_market_schedule",
    "official_benchmark",
    "model_assumption",
  ]),
  sourceUrl: z.httpUrl(),
  sourceTitle: nonEmptyString,
  effectiveDate: z.iso.date(),
  appliesTo: nonEmptyString,
  commodityGroup: z.enum(COMMODITY_GROUPS).nullable().optional(),
});

const MarketChargeScheduleSchema = z.strictObject({
  marketId: z.string().min(1),
  marketName: nonEmptyString,
  district: nonEmptyString,
  state: nonEmptyString,
  commodityId: z.string().min(1).nullable().optional(),
  commodityName: nonEmptyString.nullable().optional(),
  commodityGroup: z.enum(COMMODITY_GROUPS).nullable().optional(),
  charges: z.array(MarketChargeSchema).min(1),
});

const MarketChargesSchema = z.strictObject({
  schemaVersion: z.literal(MARKET_CHARGES_SCHEMA_VERSION),
  generatedAt: z.iso.datetime({ offset: true }),
  sourceMetadata: z.record(z.string(), z.unknown()),
  charges: z.array(MarketChargeScheduleSchema).min(1),
});

export type MarketCharge = z.infer<typeof MarketChargeSchema>;
export type MarketChargeSchedule = z.infer<typeof MarketChargeScheduleSchema>;
export type MarketCharges = z.infer<typeof MarketChargesSchema>;

const parsed = MarketChargesSchema.safeParse(marketChargesJson);
if (!parsed.success) {
  throw new Error(
    "Market charges schema validation failed: " +
      JSON.stringify(parsed.error.issues),
  );
}

export const marketCharges: MarketCharges = parsed.data;

// Build a deterministic mapping from commodity ID to Lasalgaon commission
// commodity group, derived from the commodity taxonomy.
//
// Lasalgaon official schedule classes:
//   foodgrains        → taxonomy foodgrain + oilseed + pulse groups
//   onion_betel_leaves → onion commodity IDs only (bulb group, onion only)
//   pomegranate        → pomegranate commodity ID
//   vegetables_grapes_tomato → vegetable group + grapes + tomato commodity IDs
//
// Commodities not covered by any Lasalgaon commission class map to undefined,
// which means commission is UNRESOLVED for that commodity at Lasalgaon.
const taxonomy = commodityTaxonomyJson as {
  taxonomy: Record<string, string[]>;
};

function buildLasalgaonCommodityGroupMap(): Map<string, CommodityGroup> {
  const map = new Map<string, CommodityGroup>();
  const tax = taxonomy.taxonomy;

  // Vegetables, grapes and tomato: vegetable group + grapes from fruit
  // (set first so onion_betel_leaves can override for onion IDs)
  for (const id of tax.vegetable ?? []) map.set(id, "vegetables_grapes_tomato");
  const grapesId = tax.fruit?.find((id) => id.includes("grapes"));
  if (grapesId) map.set(grapesId, "vegetables_grapes_tomato");

  // Pomegranate: specific ID from the fruit group
  const pomegranateId = tax.fruit?.find((id) => id.includes("pomegranate"));
  if (pomegranateId) map.set(pomegranateId, "pomegranate");

  // Onion and betel leaves: only onion IDs from the bulb group
  // (overrides vegetables_grapes_tomato for onion IDs)
  for (const id of tax.bulb ?? []) {
    if (id.includes("onion")) map.set(id, "onion_betel_leaves");
  }

  // Foodgrains: taxonomy foodgrain + oilseed + pulse groups
  // (set last, onion IDs are not in these groups so no conflict)
  for (const id of tax.foodgrain ?? []) map.set(id, "foodgrains");
  for (const id of tax.oilseed ?? []) map.set(id, "foodgrains");
  for (const id of tax.pulse ?? []) map.set(id, "foodgrains");

  return map;
}

export const COMMODITY_TO_LASALGAON_GROUP =
  buildLasalgaonCommodityGroupMap();

export function getCommodityGroup(
  commodityId?: string,
): CommodityGroup | undefined {
  if (commodityId === undefined) return undefined;
  return COMMODITY_TO_LASALGAON_GROUP.get(commodityId);
}

/**
 * Check whether a commodity group matches a schedule's commodity group.
 *
 * A schedule with commodityGroup "market_wide" matches every commodity.
 * A schedule with a specific commodityGroup matches only commodities in
 * that group. A schedule with no commodityGroup matches nothing (no
 * wildcard applicability).
 */
export function commodityGroupMatches(
  scheduleGroup: CommodityGroup | null | undefined,
  commodityGroup: CommodityGroup | undefined,
): boolean {
  if (scheduleGroup === "market_wide") return true;
  if (scheduleGroup === null || scheduleGroup === undefined) return false;
  if (commodityGroup === undefined) return false;
  return scheduleGroup === commodityGroup;
}

/**
 * Look up per-mandi charge overrides for a given market and commodity.
 *
 * Returns a map of assumptionId -> MarketCharge for overrides that apply.
 * A schedule with commodityGroup "market_wide" applies to all commodities.
 * A schedule with a specific commodityGroup applies only to commodities
 * in that group. A schedule with no commodityGroup applies to nothing
 * (no wildcard applicability).
 * Returns an empty map when no per-mandi data exists (caller falls back to
 * the global assumption registry).
 */
export function getMarketChargeOverrides(
  marketId: string,
  commodityId?: string,
): Map<string, MarketCharge> {
  const overrides = new Map<string, MarketCharge>();
  const commodityGroup = getCommodityGroup(commodityId);

  for (const schedule of marketCharges.charges) {
    if (schedule.marketId !== marketId) continue;

    // Exact commodityId match takes priority
    if (
      schedule.commodityId !== null &&
      schedule.commodityId !== undefined &&
      schedule.commodityId !== commodityId
    ) {
      continue;
    }

    // Commodity group applicability: no wildcard schedules.
    // A schedule with no commodityGroup does NOT apply to any commodity.
    if (
      !commodityGroupMatches(schedule.commodityGroup, commodityGroup)
    ) {
      continue;
    }

    for (const charge of schedule.charges) {
      // Charge-level commodity group also restricts applicability
      if (
        !commodityGroupMatches(charge.commodityGroup, commodityGroup)
      ) {
        continue;
      }
      overrides.set(charge.assumptionId, charge);
    }
  }

  return overrides;
}

/**
 * Check whether a per-mandi override exists for a given assumption, market, and commodity.
 */
export function hasMarketChargeOverride(
  assumptionId: string,
  marketId: string,
  commodityId?: string,
): boolean {
  return getMarketChargeOverrides(marketId, commodityId).has(assumptionId);
}
