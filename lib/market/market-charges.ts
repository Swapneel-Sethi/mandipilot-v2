import marketChargesJson from "../../data/market-charges.json" with {
  type: "json",
};
import { z } from "zod";

export const MARKET_CHARGES_SCHEMA_VERSION = "1.0.0" as const;

const nonEmptyString = z.string().min(1).max(1000);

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
});

const MarketChargeScheduleSchema = z.strictObject({
  marketId: z.string().min(1),
  marketName: nonEmptyString,
  district: nonEmptyString,
  state: nonEmptyString,
  commodityId: z.string().min(1).nullable().optional(),
  commodityName: nonEmptyString.nullable().optional(),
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

/**
 * Look up per-mandi charge overrides for a given market and commodity.
 *
 * Returns a map of assumptionId -> MarketCharge for overrides that apply.
 * A schedule with commodityId === null applies to all commodities at that market.
 * A schedule with a specific commodityId applies only to that commodity.
 * Returns an empty map when no per-mandi data exists (caller falls back to
 * the global assumption registry).
 */
export function getMarketChargeOverrides(
  marketId: string,
  commodityId?: string,
): Map<string, MarketCharge> {
  const overrides = new Map<string, MarketCharge>();

  for (const schedule of marketCharges.charges) {
    if (schedule.marketId !== marketId) continue;
    if (
      schedule.commodityId !== null &&
      schedule.commodityId !== undefined &&
      schedule.commodityId !== commodityId
    ) {
      continue;
    }

    for (const charge of schedule.charges) {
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
