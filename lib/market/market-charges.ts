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
  "onion",
  "pomegranate",
  "vegetables_grapes_tomato",
  "oilseed",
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
  commodityGroups: z.array(z.enum(COMMODITY_GROUPS)).optional(),
});

const MarketChargeScheduleSchema = z.strictObject({
  marketId: z.string().min(1),
  marketName: nonEmptyString,
  district: nonEmptyString,
  state: nonEmptyString,
  commodityId: z.string().min(1).nullable().optional(),
  commodityName: nonEmptyString.nullable().optional(),
  commodityGroups: z.array(z.enum(COMMODITY_GROUPS)).optional(),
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

// Build a deterministic mapping from commodity ID to Lasalgaon charge
// applicability groups, derived ONLY from the official Lasalgaon source
// (https://apmclasalgaon.com/eng/market-size.php).
//
// Commission applicability:
//   foodgrains        → 3%   (maize, wheat, rice, bajra, jowar, gram, tur, moong, udad)
//   onion             → 4%   (onion varieties only)
//   pomegranate       → 5%   (pomegranate)
//   vegetables_grapes_tomato → 6% (vegetables, grapes, tomato)
//   All other commodities → UNRESOLVED for commission
//
// Labour applicability:
//   hamali            → onion ("onions & other produce" — only onions defensible)
//   weighing          → onion ("onion and other produce" — only onions defensible)
//   warai             → onion + foodgrains + oilseed ("loose onions, foodgrains, oilseeds")
//   unloading         → onion + foodgrains + oilseed ("bagged/packed onions, foodgrains, oilseeds")
//
// Commodity taxonomy groups (singular, from MandiPilot classification layer)
// are NOT automatically Lasalgaon charge applicability. They are used only
// to derive the Lasalgaon-specific group mappings below.
const LASALGAON_FOODGRAIN_IDS = [
  "cmd-bajra-pearl-millet-cumbu-other-1890e8cecb",
  "cmd-bengal-gram-gram-whole-average-whole-96e1dab46a",
  "cmd-bengal-gram-gram-whole-other-b90b4761b7",
  "cmd-black-gram-dal-urd-dal-other-a5a96454dc",
  "cmd-black-gram-urd-beans-whole-mogan-medium-660dbf5009",
  "cmd-black-gram-urd-beans-whole-other-70b4719ff3",
  "cmd-cowpea-lobia-karamani-other-f0fab67d6f",
  "cmd-green-gram-dal-moong-dal-other-5a0a9dab83",
  "cmd-green-gram-moong-whole-green-whole-efbd5e5f35",
  "cmd-green-gram-moong-whole-other-7d0addc86d",
  "cmd-green-peas-other-4db3ac1ab8",
  "cmd-green-peas-white-fozi-d7354add51",
  "cmd-jowar-sorghum-jowar-white-3e6ddd62b8",
  "cmd-jowar-sorghum-kesari-d86df176b6",
  "cmd-jowar-sorghum-other-9ea7cad8ce",
  "cmd-jowar-sorghum-red-126c3b0917",
  "cmd-lentil-masur-whole-other-184bbae57d",
  "cmd-maize-deshi-red-5996fef964",
  "cmd-maize-other-2779938414",
  "cmd-maize-yellow-18f76fe10c",
  "cmd-masur-dal-other-59957f59c5",
  "cmd-mataki-other-ace72c463e",
  "cmd-paddy-common-other-137ff21b3e",
  "cmd-paddy-common-paddy-3d91024cdd",
  "cmd-ragi-finger-millet-other-0f2263db4b",
  "cmd-red-gram-arhar-tur-whole-other-6c648ed535",
  "cmd-red-gram-split-arhar-dal-tur-dal-other-322f968393",
  "cmd-rice-1009-kar-f910c2bae2",
  "cmd-rice-other-7b5c39a8b4",
  "cmd-wheat-bansi-69a7c66665",
  "cmd-wheat-maharashtra-2189-b2d9a1c82e",
  "cmd-wheat-other-1b7eafa958",
  "cmd-wheat-sharbati-1abaf20eda",
];

// Commodity IDs that the Lasalgaon source explicitly covers under "onion"
// for commission (4%) and labour:
const LASALGAON_ONION_IDS = [
  "cmd-onion-1st-sort-de848458f9",
  "cmd-onion-2nd-sort-29f69fa928",
  "cmd-onion-chinchwad-8362564acf",
  "cmd-onion-green-other-de2eded98b",
  "cmd-onion-local-3c8412d72d",
  "cmd-onion-other-20282fb0b0",
  "cmd-onion-pole-b77094ec36",
  "cmd-onion-red-4d86651905",
  "cmd-onion-unhali-2fcf6f75f7",
];

// Commodity IDs under "oilseed" for Lasalgaon labour (warai/unloading):
const LASALGAON_OILSEED_IDS = [
  "cmd-ground-nut-seed-local-730cea5bdc",
  "cmd-ground-nut-seed-other-6ea4380198",
  "cmd-groundnut-other-896daa06a9",
  "cmd-mustard-seed-other-2e6d1e7f34",
  "cmd-safflower-other-1942cd21a3",
  "cmd-sesamum-sesame-gingelly-til-other-79eb653e8b",
  "cmd-sesamum-sesame-gingelly-til-white-41d810b8ef",
  "cmd-soyabean-other-f915e233a3",
  "cmd-soyabean-yellow-e46674e06f",
  "cmd-sunflower-sunflower-seed-other-dfa6a39924",
];

// Commodity IDs under "pomegranate":
const LASALGAON_POMEGRANATE_IDS = [
  "cmd-pomegranate-other-7de043f800",
];

// Commodity IDs under "vegetables_grapes_tomato":
const LASALGAON_VEG_GRAPES_TOMATO_IDS = [
  "cmd-bhindi-ladies-finger-other-0c7ee2e6a7",
  "cmd-bitter-gourd-other-8b92fb8a4e",
  "cmd-bottle-gourd-other-6ddb430bea",
  "cmd-brinjal-other-67d442e069",
  "cmd-cabbage-other-4d4a666b62",
  "cmd-carrot-other-7cf606c756",
  "cmd-cauliflower-other-3823b88ef7",
  "cmd-chow-chow-other-f2f7a85b8a",
  "cmd-cucumbar-kheera-other-557082f4d4",
  "cmd-drumstick-other-c9f78334e8",
  "cmd-elephant-yam-suran-amorphophallus-other-24fa10d146",
  "cmd-french-beans-frasbean-other-47cca1740d",
  "cmd-ginger-green-other-4e11e6b40c",
  "cmd-green-chilli-other-174d3acad4",
  "cmd-green-peas-other-4db3ac1ab8",
  "cmd-green-peas-white-fozi-d7354add51",
  "cmd-guava-other-a4265b9be5",
  "cmd-lime-other-ee596c9609",
  "cmd-little-gourd-kundru-other-350aac37e4",
  "cmd-mango-raw-ripe-other-2d54533dc7",
  "cmd-methi-leaves-other-d4140dcb01",
  "cmd-mint-pudina-other-3b856b828f",
  "cmd-mousambi-sweet-lime-other-a31edc4e57",
  "cmd-onion-green-other-de2eded98b",
  "cmd-onion-local-3c8412d72d",
  "cmd-onion-other-20282fb0b0",
  "cmd-onion-pole-b77094ec36",
  "cmd-onion-red-4d86651905",
  "cmd-onion-unhali-2fcf6f75f7",
  "cmd-orange-other-5f9b13615b",
  "cmd-papaya-other-17df7640fa",
  "cmd-pear-marasebu-other-21ab4b2eb1",
  "cmd-peas-wet-other-09c7db0386",
  "cmd-pineapple-other-a4cb4efbe3",
  "cmd-plum-other-4d42157a22",
  "cmd-pointed-gourd-parval-other-cbc2607b32",
  "cmd-pomegranate-other-7de043f800",
  "cmd-potato-local-3ac1f6b769",
  "cmd-potato-other-5756bc2f37",
  "cmd-pumpkin-other-1b6377f882",
  "cmd-raddish-other-ccb01b2477",
  "cmd-ridgeguard-tori-other-1337714f62",
  "cmd-seetapal-other-c82370a701",
  "cmd-snakeguard-other-bf539750c2",
  "cmd-spinach-other-b46a889ebf",
  "cmd-sweet-potato-other-69cbb5b606",
  "cmd-sweet-pumpkin-other-0d9b5f39c6",
  "cmd-tamarind-fruit-other-aefa52de9e",
  "cmd-tender-coconut-other-55e19ea37b",
  "cmd-tomato-local-50055a263b",
  "cmd-tomato-other-516c89d7d5",
  "cmd-water-melon-other-a0e3608681",
  "cmd-grapes-other-ec169a043c",
];

function buildLasalgaonCommodityGroupsMap(): Map<string, CommodityGroup[]> {
  const map = new Map<string, CommodityGroup[]>();

  function add(id: string, group: CommodityGroup) {
    const existing = map.get(id) ?? [];
    if (!existing.includes(group)) {
      map.set(id, [...existing, group]);
    }
  }

  // Foodgrains → commission only
  for (const id of LASALGAON_FOODGRAIN_IDS) {
    add(id, "foodgrains");
  }

  // Onion → commission + hamali + weighing + warai + unloading
  for (const id of LASALGAON_ONION_IDS) {
    add(id, "onion");
  }

  // Pomegranate → commission only
  for (const id of LASALGAON_POMEGRANATE_IDS) {
    add(id, "pomegranate");
  }

  // Vegetables, grapes, tomato → commission only
  for (const id of LASALGAON_VEG_GRAPES_TOMATO_IDS) {
    add(id, "vegetables_grapes_tomato");
  }

  // Oilseeds → warai + unloading labour only (NOT commission)
  for (const id of LASALGAON_OILSEED_IDS) {
    add(id, "oilseed");
  }

  return map;
}

export const COMMODITY_TO_LASALGAON_GROUPS =
  buildLasalgaonCommodityGroupsMap();

export function getCommodityGroups(
  commodityId?: string,
): CommodityGroup[] {
  if (commodityId === undefined) return [];
  return COMMODITY_TO_LASALGAON_GROUPS.get(commodityId) ?? [];
}

/**
 * Check whether any of the commodity's groups matches any of the schedule's
 * groups. A schedule with "market_wide" matches every commodity.
 * A schedule with no commodityGroups matches nothing (no wildcard).
 */
export function commodityGroupsMatch(
  scheduleGroups: CommodityGroup[] | null | undefined,
  commodityGroups: CommodityGroup[],
): boolean {
  if (commodityGroups.length === 0) return false;
  if (
    scheduleGroups === null ||
    scheduleGroups === undefined ||
    scheduleGroups.length === 0
  ) {
    return false;
  }
  if (scheduleGroups.includes("market_wide")) return true;
  return commodityGroups.some((g) => scheduleGroups.includes(g));
}

/**
 * Look up per-mandi charge overrides for a given market and commodity.
 *
 * Returns a map of assumptionId -> MarketCharge for overrides that apply.
 * A schedule with commodityGroups ["market_wide"] applies to all commodities.
 * A schedule with specific commodityGroups applies only to commodities
 * in at least one of those groups. A schedule with no commodityGroups
 * applies to nothing (no wildcard applicability).
 * Returns an empty map when no per-mandi data exists (caller falls back to
 * the global assumption registry).
 */
export function getMarketChargeOverrides(
  marketId: string,
  commodityId?: string,
): Map<string, MarketCharge> {
  const overrides = new Map<string, MarketCharge>();
  const commodityGroups = getCommodityGroups(commodityId);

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
    // A schedule with no commodityGroups does NOT apply to any commodity.
    if (
      !commodityGroupsMatch(schedule.commodityGroups, commodityGroups)
    ) {
      continue;
    }

    for (const charge of schedule.charges) {
      // Charge-level commodity group also restricts applicability
      if (
        !commodityGroupsMatch(charge.commodityGroups, commodityGroups)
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
