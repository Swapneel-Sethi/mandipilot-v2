import { economicsContext } from "./context.ts";
import { z } from "zod";
import type {
  Commodity,
  Market,
  PriceObservation,
  SourceRef,
} from "../market/snapshot-schema.ts";
import {
  reportedMarketCoordinatePrecision,
  type MarketLocation,
} from "../geo/market-locations.ts";
import { LOCATION_GENERATED_AT } from "../geo/supplemental-market-locations.ts";
import { ResolvedOriginSchema } from "../geo/origin.ts";
import {
  COST_BEARERS,
  FARMER_NET_EFFECTS,
  type EconomicAssumption,
  assumptionRegistry,
} from "./assumptions.ts";
import {
  resolveAssumption as resolveRegistryAssumption,
  type ResolvedAssumption,
} from "../market/market-charge-resolution.ts";
import {
  HAVERSINE_EARTH_RADIUS_METRES,
  haversineMetres,
  type LatLon,
} from "../routing/haversine.ts";
import { OSRM_PROFILE_DRIVING } from "../routing/osrm-client.ts";
import {
  buildGreatCircleFallbackResult,
  createRoadRoutingAdapter,
  type RoadRoutingResult,
} from "../routing/road-routing.ts";
import {
  ROUTE_SOURCE_GREAT_CIRCLE_FALLBACK,
  ROUTE_SOURCE_ROAD_NETWORK,
  createRoutingCache,
} from "../routing/routing-cache.ts";

function resolveAssumption(assumptionId: string, marketId?: string, commodityId?: string): ResolvedAssumption {
  const context = economicsContext();
  return resolveRegistryAssumption(
    assumptionId,
    marketId === undefined ? undefined : context.scheduleMarketIds.get(marketId) ?? marketId,
    commodityId === undefined ? undefined : context.scheduleCommodityIds.get(commodityId) ?? commodityId,
  );
}

export { HAVERSINE_EARTH_RADIUS_METRES, haversineMetres };
export const ROUTE_ENGINE_VERSION = "1.4.0" as const;
export const SUPPORTED_ROUTE_ENGINE_VERSIONS = ["1.0.0", "1.1.0", "1.2.0", "1.3.0", ROUTE_ENGINE_VERSION] as const;
export const ROUTE_ROUNDING = "half_up" as const;
export const MAX_ROUTE_QUANTITY_KG = 100_000_000;
export const MAX_STORAGE_DAYS = 3_650;
export const MAX_PRICE_OVERRIDE_PAISE_PER_QTL = 100_000_000;
export const MAX_FREIGHT_OVERRIDE_PAISE_PER_TONNE_KM = 1_000_000;

const KG_PER_QUINTAL = 100;
const KG_PER_TONNE = 1_000;
const QUINTALS_PER_TONNE = 10;
const METRES_PER_KILOMETRE = 1_000;


/**
 * Road routing adapter cache keyed by configured ROUTING_BASE_URL.
 * When ROUTING_BASE_URL is unset, distance resolution cleanly falls back
 * to Haversine great-circle estimation rather than calling an undeclared endpoint.
 */
const routingCache = createRoutingCache({ ttlMs: 24 * 60 * 60 * 1000 });
let cachedRoutingBaseUrl: string | undefined;
let cachedRoutingSnapshotTime: string | undefined;
let cachedRoadRoutingAdapter:
  | ReturnType<typeof createRoadRoutingAdapter>
  | undefined;

function getRoadRoutingAdapter():
  | ReturnType<typeof createRoadRoutingAdapter>
  | undefined {
  const configured = process.env.ROUTING_BASE_URL?.trim();
  const baseUrl = configured && configured.length > 0 ? configured : undefined;
  if (baseUrl === undefined) {
    return undefined;
  }
  if (
    cachedRoadRoutingAdapter === undefined ||
    cachedRoutingBaseUrl !== baseUrl ||
    cachedRoutingSnapshotTime !== economicsContext().snapshot.metadata.capturedAt
  ) {
    cachedRoutingBaseUrl = baseUrl;
    cachedRoutingSnapshotTime = economicsContext().snapshot.metadata.capturedAt;
    cachedRoadRoutingAdapter = createRoadRoutingAdapter({
      osrm: {
        baseUrl,
        profile: OSRM_PROFILE_DRIVING,
        timeoutMs: 25_000,
      },
      cache: routingCache,
      allowFallback: true,
      fallbackRetrievedAt: economicsContext().snapshot.metadata.capturedAt,
    });
  }
  return cachedRoadRoutingAdapter;
}
export const ROUTE_PRICE_FIELDS = ["modal", "min", "max"] as const;

const nonEmptyString = z
  .string()
  .min(1)
  .max(2_000)
  .refine((value) => value.trim() === value, {
    error: "Must not have leading or trailing whitespace",
  });

const paise = z.int().nonnegative();

export const ROUTE_ERROR_CODES = [
  "ORIGIN_UNAVAILABLE",
  "UNKNOWN_MARKET",
  "UNRESOLVED_MARKET",
  "LOCATION_SNAPSHOT_MISMATCH",
  "UNKNOWN_COMMODITY",
  "NO_PRICE_OBSERVATION",
  "PRICE_SELECTION_AMBIGUOUS",
  "UNSUPPORTED_PRICE_EVIDENCE",
  "SHRINKAGE_REQUIRES_STORAGE_DAYS",
  "SHRINKAGE_UNSUPPORTED",
  "NET_REALIZATION_NEGATIVE",
  "ARITHMETIC_OVERFLOW",
  "INVARIANT_VIOLATION",
  "ROUTING_UNAVAILABLE",
] as const;

export type RouteErrorCode = (typeof ROUTE_ERROR_CODES)[number];

export class RouteEconomicsError extends Error {
  readonly code: RouteErrorCode;
  readonly details: Record<string, unknown>;

  constructor(
    code: RouteErrorCode,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "RouteEconomicsError";
    this.code = code;
    this.details = details;
  }
}

export const RoutePriceSelectionSchema = z.strictObject({
  field: z.enum(ROUTE_PRICE_FIELDS).default("modal"),
  date: z.iso.date().optional(),
  grade: z.string().min(1).max(200).optional(),
});

export const RouteRequestSchema = z
  .strictObject({
    originMarketId: z.string().min(1).max(200).optional(),
    /**
     * A seller's origin is a geographic location. It does not have to be a
     * market, and it never has to carry a price observation for the commodity,
     * so a resolved locality is a first class alternative to an origin market.
     */
    origin: ResolvedOriginSchema.optional(),
    destinationMarketId: z.string().min(1).max(200),
    commodityId: z.string().min(1).max(200),
    quantityKg: z.int().positive().max(MAX_ROUTE_QUANTITY_KG),
    storageDays: z.int().nonnegative().max(MAX_STORAGE_DAYS).optional(),
    applyStorageShrinkage: z.boolean().optional(),
    priceSelection: RoutePriceSelectionSchema.optional(),
    pricePaisePerQtlOverride: z
      .int()
      .positive()
      .max(MAX_PRICE_OVERRIDE_PAISE_PER_QTL)
      .optional(),
    freightPaisePerTonneKmOverride: z
      .int()
      .nonnegative()
      .max(MAX_FREIGHT_OVERRIDE_PAISE_PER_TONNE_KM)
      .optional(),
  });

export type RouteRequest = z.input<typeof RouteRequestSchema>;
export type ParsedRouteRequest = z.infer<typeof RouteRequestSchema>;

export const RouteCostLineSchema = z.strictObject({
  assumptionId: z.string().min(1),
  chargeType: z.string().min(1),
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
  evidenceKind: z.enum([
    "statutory",
    "official_market_schedule",
    "official_benchmark",
    "model_assumption",
  ]),
  payer: z.enum(COST_BEARERS),
  farmerNetEffect: z.enum(FARMER_NET_EFFECTS),
  deductedFromSellerNet: z.boolean(),
  amountPaise: paise,
  basis: nonEmptyString,
  sourceUrl: z.httpUrl().optional(),
  sourceTitle: nonEmptyString.optional(),
  source: z.enum([
    "market_schedule",
    "statewide_rule",
    "statewide_guidance",
    "official_benchmark",
    "model_assumption",
    "unresolved",
  ]),
});

export const RouteMarketRefSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  district: z.string().min(1),
  state: z.string().min(1),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  coordinatePrecision: z.enum([
    "market_premise",
    "marketplace",
    "town_centroid",
    "administrative_area_centroid",
  ]),
  coordinateSource: z.literal("openstreetmap_nominatim"),
  coordinateSourceUrl: z.httpUrl(),
  coordinateCapturedAt: z.iso.datetime({ offset: true }),
});

/**
 * A route origin is either a validated market or a resolved geographic
 * location. A geographic origin has no market identity, so downstream code can
 * never mistake the seller's town for a destination market.
 */
export const RouteOriginRefSchema = z.union([
  RouteMarketRefSchema,
  ResolvedOriginSchema,
]);

export type RouteOriginRef = z.infer<typeof RouteOriginRefSchema>;

export const RouteResultSchema = z.strictObject({
  engineVersion: z.enum(SUPPORTED_ROUTE_ENGINE_VERSIONS),
  origin: RouteOriginRefSchema,
  destination: RouteMarketRefSchema,
  commodity: z.strictObject({
    id: z.string().min(1),
    name: z.string().min(1),
    variety: z.string().min(1).optional(),
    unit: z.literal("quintal"),
  }),
  quantity: z.strictObject({
    requestedKg: z.int().positive(),
    requestedQuintals: z.number().positive(),
    requestedTonnes: z.number().positive(),
    saleableKg: z.int().nonnegative(),
    saleableQuintals: z.number().nonnegative(),
    saleableTonnes: z.number().nonnegative(),
    shrinkageKg: z.int().nonnegative(),
    shrinkageQuintals: z.number().nonnegative(),
    shrinkageTonnes: z.number().nonnegative(),
  }),
  distance: z.strictObject({
    method: z.enum(["road_network", "great_circle_fallback"]),
    metres: z.int().nonnegative(),
    kilometres: z.number().nonnegative(),
    earthRadiusMetres: z.number().positive().optional(),
    provider: z.string().min(1),
    cacheKey: z.string().min(1),
    retrievedAt: z.iso.datetime({ offset: true }),
    note: nonEmptyString,
  }),
  price: z.strictObject({
    observationId: z.string().min(1),
    date: z.iso.date(),
    grade: z.string().min(1),
    field: z.enum(ROUTE_PRICE_FIELDS),
    paisePerQtl: z.int().positive(),
    sourceId: z.string().min(1),
    sourceTitle: z.string().min(1),
  }),
  grossSaleValuePaise: paise,
  costLines: z.array(RouteCostLineSchema),
  totalSellerBorneCostPaise: paise,
  totalBuyerBorneCostPaise: paise,
  netRealizationPaise: z.int(),
  netPerKg: z.strictObject({
    roundedPaise: z.int(),
    unit: z.literal("paise_per_kg"),
    exactRupees: nonEmptyString,
  }),
  netPerQuintal: z.strictObject({
    roundedPaise: z.int(),
    unit: z.literal("paise_per_quintal"),
    exactRupees: nonEmptyString,
  }),
  netPerTonne: z.strictObject({
    roundedPaise: z.int(),
    unit: z.literal("paise_per_tonne"),
    exactRupees: nonEmptyString,
  }),
  currency: z.literal("INR"),
  moneyUnit: z.literal("paise"),
  conversions: z.strictObject({
    kilogramsPerQuintal: z.literal(KG_PER_QUINTAL),
    kilogramsPerTonne: z.literal(KG_PER_TONNE),
    quintalsPerTonne: z.literal(QUINTALS_PER_TONNE),
    metresPerKilometre: z.literal(METRES_PER_KILOMETRE),
  }),
  rounding: z.literal(ROUTE_ROUNDING),
  assumptions: z.strictObject({
    registryVersion: z.string().min(1),
    used: z.array(
      z.strictObject({
        id: z.string().min(1),
        version: z.string().min(1),
        appliesTo: z.string().min(1),
      }),
    ),
  }),
  warnings: z.array(nonEmptyString),
  economicCoverageStatus: z.enum([
    "COMPLETE",
    "PROVISIONAL",
    "INSUFFICIENT_EVIDENCE",
    "NO_DEFENSIBLE_WINNER",
  ]),
  unresolvedSellerChargeTypes: z.array(z.string()),
  unresolvedBuyerChargeTypes: z.array(z.string()),
  materialSellerChargesUnresolved: z.boolean(),
  economicCoverageConfidence: z.enum(["high", "medium", "low"]),
});

export type RouteCostLine = z.infer<typeof RouteCostLineSchema>;
export type RouteResult = z.infer<typeof RouteResultSchema>;

function invariant(
  condition: boolean,
  message: string,
  details: Record<string, unknown> = {},
): asserts condition {
  if (!condition) {
    throw new RouteEconomicsError("INVARIANT_VIOLATION", message, details);
  }
}

function mulDivRound(
  value: number,
  multiplier: number,
  divisor: number,
): number {
  invariant(
    Number.isSafeInteger(value),
    "mulDivRound value must be a safe integer",
    { value },
  );
  invariant(
    Number.isSafeInteger(multiplier) && multiplier >= 0,
    "mulDivRound multiplier must be a non-negative safe integer",
    { multiplier },
  );
  invariant(
    Number.isSafeInteger(divisor) && divisor > 0,
    "mulDivRound divisor must be a positive safe integer",
    { divisor },
  );

  const numerator = BigInt(value) * BigInt(multiplier);
  const absolute = numerator < BigInt(0) ? -numerator : numerator;
  const rounded = (absolute + BigInt(Math.floor(divisor / 2))) / BigInt(divisor);
  const numeric = Number(numerator < BigInt(0) ? -rounded : rounded);

  if (!Number.isSafeInteger(numeric)) {
    throw new RouteEconomicsError(
      "ARITHMETIC_OVERFLOW",
      "Rounded monetary result exceeds the safe integer range",
      { value, multiplier, divisor },
    );
  }

  return numeric;
}

function exactRupeesPerUnit(
  netPaise: number,
  quantityKg: number,
  kilogramsPerUnit: number,
): string {
  invariant(
    Number.isSafeInteger(netPaise),
    "exactRupeesPerUnit netPaise must be a safe integer",
    { netPaise },
  );
  invariant(
    Number.isSafeInteger(quantityKg) && quantityKg > 0,
    "exactRupeesPerUnit quantityKg must be a positive safe integer",
    { quantityKg },
  );

  const scale = BigInt(1_000_000);
  const scaled =
    (BigInt(netPaise) * BigInt(kilogramsPerUnit) * scale) /
    (BigInt(100) * BigInt(quantityKg));
  const absolute = scaled < BigInt(0) ? -scaled : scaled;
  const whole = absolute / scale;
  const fraction = (absolute % scale)
    .toString()
    .padStart(6, "0")
    .replace(/0+$/, "");

  const formatted = fraction.length === 0 ? whole.toString() : `${whole}.${fraction}`;
  return scaled < BigInt(0) ? `-${formatted}` : formatted;
}

async function roadDistance(
  origin: LatLon,
  destination: LatLon,
): Promise<RoadRoutingResult> {
  const adapter = getRoadRoutingAdapter();
  if (adapter === undefined) {
    return buildGreatCircleFallbackResult(
      origin.latitude,
      origin.longitude,
      destination.latitude,
      destination.longitude,
      economicsContext().snapshot.metadata.capturedAt,
    );
  }
  return adapter.routeDistance(
    origin.latitude,
    origin.longitude,
    destination.latitude,
    destination.longitude,
  );
}

function resolveMarket(
  marketId: string,
  role: "origin" | "destination",
): { market: Market; location: MarketLocation } {
  const market = economicsContext().marketById.get(marketId);
  if (market === undefined) {
    throw new RouteEconomicsError(
      "UNKNOWN_MARKET",
      `Unknown ${role} market: ${marketId}`,
      { role, marketId },
    );
  }

  if (market.state.trim().toLowerCase() !== "maharashtra") {
    throw new RouteEconomicsError("UNKNOWN_MARKET", `Only Maharashtra markets are supported`, { role, marketId });
  }

  const location = economicsContext().locationByMarketId.get(marketId);
  if (location === undefined) {
    throw new RouteEconomicsError(
      "UNRESOLVED_MARKET",
      `${role[0]?.toUpperCase()}${role.slice(1)} market has no validated coordinates: ${marketId}`,
      { role, marketId, marketName: market.name },
    );
  }

  if (
    location.canonicalMarketName !== market.name ||
    location.district !== market.district ||
    location.state !== market.state
  ) {
    throw new RouteEconomicsError(
      "LOCATION_SNAPSHOT_MISMATCH",
      `Location registry record does not match snapshot identity for ${marketId}`,
      {
        role,
        marketId,
        snapshot: {
          name: market.name,
          district: market.district,
          state: market.state,
        },
        location: {
          name: location.canonicalMarketName,
          district: location.district,
          state: location.state,
        },
      },
    );
  }

  return { market, location };
}

function resolveCommodity(commodityId: string): Commodity {
  const commodity = economicsContext().commodityById.get(commodityId);
  if (commodity === undefined) {
    throw new RouteEconomicsError(
      "UNKNOWN_COMMODITY",
      `Unknown commodity: ${commodityId}`,
      { commodityId },
    );
  }
  return commodity;
}

function resolvePrice(
  request: ParsedRouteRequest,
  destinationMarketId: string,
): { observation: PriceObservation; source: SourceRef } {
  const selection = request.priceSelection ?? {
    field: "modal" as const,
    date: undefined,
    grade: undefined,
  };
  const candidates = economicsContext().snapshot.priceObservations.filter(
    (observation) =>
      observation.marketId === destinationMarketId &&
      observation.commodityId === request.commodityId,
  );

  if (candidates.length === 0) {
    throw new RouteEconomicsError(
      "NO_PRICE_OBSERVATION",
      "No observed price exists for the destination market and commodity",
      {
        destinationMarketId,
        commodityId: request.commodityId,
      },
    );
  }

  const latestDate = [...new Set(candidates.map((item) => item.date))]
    .sort()
    .at(-1);
  invariant(latestDate !== undefined, "Price candidates must include a date");

  const selectedDate = selection.date ?? latestDate;
  let selected = candidates.filter(
    (observation) => observation.date === selectedDate,
  );

  if (selection.grade !== undefined) {
    selected = selected.filter(
      (observation) => observation.grade === selection.grade,
    );
  }

  if (selected.length === 0) {
    throw new RouteEconomicsError(
      "NO_PRICE_OBSERVATION",
      "No observed price matches the requested date and grade",
      {
        destinationMarketId,
        commodityId: request.commodityId,
        date: selectedDate,
        grade: selection.grade ?? null,
      },
    );
  }

  if (selected.length > 1) {
    throw new RouteEconomicsError(
      "PRICE_SELECTION_AMBIGUOUS",
      "Multiple observed grades match; supply priceSelection.grade",
      {
        destinationMarketId,
        commodityId: request.commodityId,
        date: selectedDate,
        grades: selected.map((observation) => observation.grade).sort(),
      },
    );
  }

  const observation = selected[0];
  invariant(observation !== undefined, "Selected price must exist");

  const source = economicsContext().sourceById.get(observation.sourceId);
  if (source === undefined) {
    throw new RouteEconomicsError(
      "UNSUPPORTED_PRICE_EVIDENCE",
      "Observed price references an unknown source",
      {
        observationId: observation.id,
        sourceId: observation.sourceId,
      },
    );
  }

  return { observation, source };
}

function marketRef(
  market: Market,
  location: MarketLocation,
): z.infer<typeof RouteMarketRefSchema> {
  return {
    id: market.id,
    name: market.name,
    district: market.district,
    state: market.state,
    latitude: location.latitude,
    longitude: location.longitude,
    coordinatePrecision: reportedMarketCoordinatePrecision(location, LOCATION_GENERATED_AT),
    coordinateSource: location.source,
    coordinateSourceUrl: location.sourceUrl,
    coordinateCapturedAt: location.capturedAt,
  };
}

function assumptionApplies(
  assumption: EconomicAssumption,
  destinationState: string,
): boolean {
  if (assumption.jurisdiction.startsWith("Maharashtra")) {
    return destinationState === "Maharashtra";
  }
  return assumption.jurisdiction === "India";
}

function toCostLine(
  assumption: EconomicAssumption,
  amountPaise: number,
  basis: string,
  source:
    | "market_schedule"
    | "statewide_rule"
    | "statewide_guidance"
    | "official_benchmark"
    | "model_assumption"
    | "unresolved",
  chargeType: string,
): RouteCostLine {
  const deductedFromSellerNet =
    assumption.costBearer === "farmer_seller" &&
    assumption.farmerNetEffect === "deduct";

  invariant(
    !(
      assumption.costBearer === "buyer_trader" &&
      assumption.farmerNetEffect === "deduct"
    ),
    `Registry assumption ${assumption.id} illegally deducts a buyer-borne cost`,
    { assumptionId: assumption.id },
  );

  return {
    assumptionId: assumption.id,
    chargeType,
    label: assumption.label,
    category: assumption.category,
    evidenceKind: assumption.evidenceKind,
    payer: assumption.costBearer,
    farmerNetEffect: assumption.farmerNetEffect,
    deductedFromSellerNet,
    amountPaise,
    basis,
    sourceUrl: assumption.sourceUrl,
    sourceTitle: assumption.sourceTitle,
    source,
  };
}

function priceFieldKey(
  field: (typeof ROUTE_PRICE_FIELDS)[number],
): "modalPaisePerQtl" | "minPaisePerQtl" | "maxPaisePerQtl" {
  if (field === "min") {
    return "minPaisePerQtl";
  }
  if (field === "max") {
    return "maxPaisePerQtl";
  }
  return "modalPaisePerQtl";
}

/**
 * Resolves the seller's origin. A market origin keeps its exact existing
 * shape. A geographic origin is used exactly as supplied, with its own
 * provenance, and is never converted into, or substituted by, a market.
 */
function resolveRouteOrigin(request: ParsedRouteRequest): {
  originRef: RouteOriginRef;
  origin: LatLon;
} {
  if (request.origin !== undefined) {
    if (request.origin.state.trim().toLowerCase() !== "maharashtra") {
      throw new RouteEconomicsError("ORIGIN_UNAVAILABLE", "Only Maharashtra origins are supported");
    }
    invariant(
      request.originMarketId === undefined,
      "Route request must supply exactly one origin, not both originMarketId and a geographic origin",
    );
    return {
      originRef: request.origin,
      origin: {
        latitude: request.origin.latitude,
        longitude: request.origin.longitude,
      },
    };
  }

  const originMarketId = request.originMarketId;
  invariant(
    originMarketId !== undefined,
    "Route request must supply either originMarketId or a geographic origin",
  );

  const { market, location } = resolveMarket(originMarketId, "origin");
  return { originRef: marketRef(market, location), origin: location };
}

export async function calculateRouteEconomics(
  input: RouteRequest,
): Promise<RouteResult> {
  const request = RouteRequestSchema.parse(input);
  const { originRef, origin } = resolveRouteOrigin(request);
  const { market: destinationMarket, location: destinationLocation } =
    resolveMarket(request.destinationMarketId, "destination");
  const commodity = resolveCommodity(request.commodityId);
  const { observation, source } = resolvePrice(
    request,
    destinationMarket.id,
  );

  const selection = request.priceSelection ?? {
    field: "modal" as const,
    date: undefined,
    grade: undefined,
  };
  const pricePaise =
    request.pricePaisePerQtlOverride ??
    observation[priceFieldKey(selection.field)];

  invariant(
    Number.isSafeInteger(pricePaise) && pricePaise > 0,
    "Selected price must be a positive integer paise value",
    { observationId: observation.id, pricePaise },
  );

  const routing = await roadDistance(origin, destinationLocation);
  const requestedKg = request.quantityKg;
  const grossSaleValuePaise = mulDivRound(pricePaise, requestedKg, 100);

  const costLines: RouteCostLine[] = [];
  const usedAssumptions: Array<{
    id: string;
    version: string;
    appliesTo: string;
  }> = [];
  const warnings: string[] = ["The guided sale estimate does not include all possible costs: packing for most commodities, cleaning, grading, first-mile carting, separate farm loading, transit losses, payment charges, brokerage, taxes and storage may be unknown. Net is not cultivation profit."];
  const unresolvedSellerChargeTypes: string[] = [];
  const unresolvedBuyerChargeTypes: string[] = [];

  const chargeTypeForAssumption: Record<string, string> = {
    "road-freight-national-benchmark": "freight",
    "commission-adati-maharashtra": "commission",
    "market-fee-maharashtra-apmc": "market_fee",
    "supervision-cost-maharashtra-apmc": "supervision_fee",
    "loading-hamali-lasalgaon": "hamali",
    "unloading-utarai-lasalgaon": "unloading",
    "handling-warai-lasalgaon": "handling",
    "weighing-tolai-lasalgaon": "weighing",
    "storage-cost-configurable": "storage",
    "storage-shrinkage-rice-cag": "shrinkage",
    "storage-shrinkage-wheat-cag": "shrinkage",
    "post-harvest-loss-perishables": "post_harvest_loss",
  };

  const pushUnresolvedSellerCharge = (
    resolved: ResolvedAssumption,
  ): void => {
    const chargeType =
      chargeTypeForAssumption[resolved.assumption.id] ?? resolved.assumption.id;
    unresolvedSellerChargeTypes.push(chargeType);
    warnings.push(
      `Unresolved seller charge: ${chargeType} at ${resolved.assumption.appliesTo ?? resolved.assumption.id}. No exact official market schedule located.`,
    );
  };

  const pushUnresolvedBuyerCharge = (
    resolved: ResolvedAssumption,
  ): void => {
    const chargeType =
      chargeTypeForAssumption[resolved.assumption.id] ?? resolved.assumption.id;
    unresolvedBuyerChargeTypes.push(chargeType);
  };

  const freight = resolveAssumption(
    "road-freight-national-benchmark",
    request.destinationMarketId,
    request.commodityId,
  );
  if (assumptionApplies(freight.assumption, destinationMarket.state)) {
    if (freight.unresolved) {
      pushUnresolvedSellerCharge(freight);
    } else {
      const freightValue =
        request.freightPaisePerTonneKmOverride ?? freight.assumption.value;
      const amount = mulDivRound(
        requestedKg * routing.distanceMetres,
        freightValue,
        KG_PER_TONNE * METRES_PER_KILOMETRE,
      );
      const distanceSourceLabel =
        routing.source === ROUTE_SOURCE_ROAD_NETWORK
          ? "road-network distance"
          : "great-circle fallback distance (not road)";
      costLines.push(
        toCostLine(
          freight.assumption,
          amount,
          `${freightValue} paise/tonne-km x (${requestedKg} kg / ${KG_PER_TONNE} kg per tonne) x (${routing.distanceMetres} m / ${METRES_PER_KILOMETRE} m per km); ${distanceSourceLabel}.${request.freightPaisePerTonneKmOverride === undefined ? "" : " Scenario freight override applied; registry value is not used for this line."}`,
          freight.source,
          "freight",
        ),
      );
      if (!usedAssumptions.some((entry) => entry.id === freight.assumption.id)) {
        usedAssumptions.push({
          id: freight.assumption.id,
          version: freight.assumption.version,
          appliesTo: freight.assumption.appliesTo,
        });
      }
    }
  }

  const specificCommission = resolveAssumption(
    "commission-adati-maharashtra",
    request.destinationMarketId,
    request.commodityId,
  );
  const commission = specificCommission.unresolved && destinationMarket.state === "Maharashtra"
    ? resolveAssumption("buyer-commission-onion-proxy") : specificCommission;
  if (commission !== specificCommission) warnings.push("Buyer commission is estimated from an undated Lasalgaon onion schedule, not a local rate. The schedule states a different payer; buyer incidence is an assumption and requires confirmation.");
  if (assumptionApplies(commission.assumption, destinationMarket.state)) {
    if (commission.unresolved) {
      pushUnresolvedBuyerCharge(commission);
    } else {
      const amount = mulDivRound(
        grossSaleValuePaise,
        commission.assumption.value,
        10_000,
      );
      costLines.push(
        toCostLine(
          commission.assumption,
          amount,
          `${commission.assumption.value} bps x gross sale value ${grossSaleValuePaise} paise. Buyer-borne under the model; the cited Lasalgaon schedule describes seller incidence, so verify actual payer.`,
          commission.source,
          "commission",
        ),
      );
      if (!usedAssumptions.some((entry) => entry.id === commission.assumption.id)) {
        usedAssumptions.push({
          id: commission.assumption.id,
          version: commission.assumption.version,
          appliesTo: commission.assumption.appliesTo,
        });
      }
    }
  }

  const specificMarketFee = resolveAssumption(
    "market-fee-maharashtra-apmc",
    request.destinationMarketId,
    request.commodityId,
  );
  const marketFee = specificMarketFee.unresolved && destinationMarket.state === "Maharashtra"
    ? resolveAssumption("buyer-market-fee-proxy") : specificMarketFee;
  if (marketFee !== specificMarketFee) warnings.push("Buyer market fee is an estimate based on an undated Lasalgaon schedule, not a local rate; exemptions and actual fees may differ.");
  if (assumptionApplies(marketFee.assumption, destinationMarket.state)) {
    if (marketFee.unresolved) {
      pushUnresolvedBuyerCharge(marketFee);
    } else {
      const amount = mulDivRound(
        grossSaleValuePaise,
        marketFee.assumption.value,
        10_000,
      );
      costLines.push(
        toCostLine(
          marketFee.assumption,
          amount,
          `${marketFee.assumption.value} bps x gross sale value ${grossSaleValuePaise} paise; buyer-borne by statute, not deducted from seller net.`,
          marketFee.source,
          "market_fee",
        ),
      );
      if (!usedAssumptions.some((entry) => entry.id === marketFee.assumption.id)) {
        usedAssumptions.push({
          id: marketFee.assumption.id,
          version: marketFee.assumption.version,
          appliesTo: marketFee.assumption.appliesTo,
        });
      }
    }
  }

  const supervision = resolveAssumption(
    "supervision-cost-maharashtra-apmc",
    request.destinationMarketId,
    request.commodityId,
  );
  if (assumptionApplies(supervision.assumption, destinationMarket.state)) {
    if (supervision.unresolved) {
      pushUnresolvedBuyerCharge(supervision);
    } else {
      const amount = mulDivRound(
        grossSaleValuePaise,
        supervision.assumption.value,
        10_000,
      );
      costLines.push(
        toCostLine(
          supervision.assumption,
          amount,
          `${supervision.assumption.value} bps x gross sale value ${grossSaleValuePaise} paise; buyer-borne statutory guidance, not deducted from seller net.`,
          supervision.source,
          "supervision_fee",
        ),
      );
      if (!usedAssumptions.some((entry) => entry.id === supervision.assumption.id)) {
        usedAssumptions.push({
          id: supervision.assumption.id,
          version: supervision.assumption.version,
          appliesTo: supervision.assumption.appliesTo,
        });
      }
    }
  }

  const sellerLabourAssumptionIds = [
    "loading-hamali-lasalgaon",
    "unloading-utarai-lasalgaon",
    "handling-warai-lasalgaon",
    "weighing-tolai-lasalgaon",
  ] as const;

  const labour = sellerLabourAssumptionIds.map((id) => resolveAssumption(id, request.destinationMarketId, request.commodityId));
  const fallbackHandling = destinationMarket.state === "Maharashtra" && labour.slice(0, 3).some(item => item.unresolved)
    ? resolveAssumption("labour-hamali-khamgaon-estimate") : undefined;
  const fallbackWeighing = destinationMarket.state === "Maharashtra" && labour[3].unresolved
    ? resolveAssumption("weighing-tolai-khamgaon-estimate") : undefined;
  // Loose warai and packed utarai are alternatives. We lack a packaging
  // input, so select packed when both apply and disclose that assumption.
  const assumePacked = !labour[1].unresolved && !labour[2].unresolved;
  let specificHandlingPaise = 0;
  function addLabourCost(resolved: ResolvedAssumption, chargeType: string, note = ""): number {
    const amount = mulDivRound(requestedKg, resolved.assumption.value, KG_PER_QUINTAL);
    const isProxy = resolved.source === "model_assumption";
    costLines.push(toCostLine(resolved.assumption, amount,
      `${resolved.assumption.value} paise/quintal x ${requestedKg} kg / ${KG_PER_QUINTAL} kg per quintal.${isProxy ? " Estimated using a 2020 Khamgaon jowar transaction as a proxy; not a local quote." : ""}${note}`,
      resolved.source, chargeType));
    usedAssumptions.push({ id: resolved.assumption.id, version: resolved.assumption.version, appliesTo: resolved.assumption.appliesTo });
    return amount;
  }
  for (let index = 0; index < labour.length; index++) {
    const resolved = labour[index];
    if (!assumptionApplies(resolved.assumption, destinationMarket.state)) continue;
    if (resolved.unresolved) {
      if ((index < 3 && fallbackHandling) || (index === 3 && fallbackWeighing)) continue;
      pushUnresolvedSellerCharge(resolved);
      continue;
    }
    if (index === 2 && assumePacked) continue;
    const amount = addLabourCost(resolved, chargeTypeForAssumption[sellerLabourAssumptionIds[index]] ?? sellerLabourAssumptionIds[index],
      index === 1 && assumePacked ? " Assumed packed produce; loose warai is an alternative, not an additional charge." : "");
    if (index < 3) specificHandlingPaise += amount;
  }
  if (fallbackHandling) {
    const benchmark = mulDivRound(requestedKg, fallbackHandling.assumption.value, KG_PER_QUINTAL);
    // Partial schedules: do not add the combined benchmark on top of known
    // handling. Use the larger of benchmark or applicable specific charges.
    const topUp = Math.max(0, benchmark - specificHandlingPaise);
    const basis = `Estimated combined handling benchmark ${benchmark} paise less ${specificHandlingPaise} paise in included specific handling, floored at zero = ${topUp} paise. Assumes overlap; based on 2020 Khamgaon jowar, not a destination-specific quote.`;
    costLines.push({ ...toCostLine(fallbackHandling.assumption, topUp, basis, fallbackHandling.source, "hamali"), label: specificHandlingPaise > 0 ? "Additional combined handling (estimate)" : fallbackHandling.assumption.label });
    usedAssumptions.push({ id: fallbackHandling.assumption.id, version: fallbackHandling.assumption.version, appliesTo: fallbackHandling.assumption.appliesTo });
  }
  if (fallbackWeighing) {
    const handlingTotal = costLines.filter(line => line.deductedFromSellerNet &&
      ["loading-hamali-lasalgaon", "unloading-utarai-lasalgaon", "handling-warai-lasalgaon", "labour-hamali-khamgaon-estimate"].includes(line.assumptionId)
    ).reduce((sum, line) => sum + line.amountPaise, 0);
    const benchmark = mulDivRound(requestedKg, fallbackWeighing.assumption.value, KG_PER_QUINTAL);
    const topUp = Math.max(0, benchmark - handlingTotal);
    const basis = `Estimated weighing benchmark ${benchmark} paise less ${handlingTotal} paise included handling, floored at zero = ${topUp} paise. Assumes weighing includes handling; 2020 Khamgaon jowar proxy, not a local quote.`;
    costLines.push({ ...toCostLine(fallbackWeighing.assumption, topUp, basis, fallbackWeighing.source, "weighing"), label: "Additional weighing above handling (estimate)" });
    usedAssumptions.push({ id: fallbackWeighing.assumption.id, version: fallbackWeighing.assumption.version, appliesTo: fallbackWeighing.assumption.appliesTo });
  }
  if (assumePacked) warnings.push("Handling assumes packed produce; loose-produce warai is an alternative, not an additional charge.");
  if (fallbackHandling || fallbackWeighing) {
    warnings.push("Labour estimates use a 2020 Khamgaon jowar transaction as a rough proxy, not current destination-specific rates; actual charges, overlap and packaging may differ. The weighing proxy is reduced by included handling to avoid potential overlap; if weighing is separately charged, actual total may be higher.");
  }

  // A commodity-specific material-only proxy; never extrapolate onion bags to
  // other produce or treat the proxy as a market tariff. Handling is separate.
  if (destinationMarket.state === "Maharashtra" && commodity.name.trim().toLowerCase() === "onion") {
    const packing = resolveAssumption("onion-packing-western-maharashtra-proxy");
    const amount = mulDivRound(requestedKg, packing.assumption.value, KG_PER_QUINTAL);
    costLines.push(toCostLine(packing.assumption, amount,
      `${packing.assumption.value} paise/quintal x ${requestedKg} kg / 100; prorated 50 kg nylon-bag material proxy from a 2025 western Maharashtra onion storage study, not a local quote.`,
      packing.source, "packing_material"));
    usedAssumptions.push({ id: packing.assumption.id, version: packing.assumption.version, appliesTo: packing.assumption.appliesTo });
    warnings.push("Onion bag cost is a prorated historical storage-study proxy, not a verified charge for this sale. Packaging may be reused, different or unnecessary; sewing is not included.");
  }

  if (request.storageDays !== undefined && request.storageDays > 0) {
    const storage = resolveAssumption(
      "storage-mswc-bajari-proxy",
      request.destinationMarketId,
      request.commodityId,
    );
    const months = Math.ceil(request.storageDays / 30);
    const amount = mulDivRound(
      requestedKg * months,
      storage.assumption.value,
      KG_PER_QUINTAL,
    );
    costLines.push(
      toCostLine(
        storage.assumption,
        amount,
        `${storage.assumption.value} paise/quintal/month x ${months} month(s) x ${requestedKg} kg / ${KG_PER_QUINTAL} kg per quintal; months are ceil(storageDays / 30).`,
        storage.source,
        "storage",
      ),
    );

    usedAssumptions.push({ id: storage.assumption.id, version: storage.assumption.version, appliesTo: storage.assumption.appliesTo });
    warnings.push("Storage uses an older MSWC Bajari dry-warehouse benchmark as an estimate, not a current local or cold-storage quote; actual rates and terms may differ.");
  }

  let shrinkageKg = 0;

  if (request.applyStorageShrinkage === true) {
    if (request.storageDays === undefined || request.storageDays <= 0) {
      throw new RouteEconomicsError(
        "SHRINKAGE_REQUIRES_STORAGE_DAYS",
        "Storage shrinkage requires a positive storageDays value",
        { storageDays: request.storageDays ?? null },
      );
    }

    const commodityName = commodity.name.toLowerCase();
    const shrinkageAssumptionId =
      commodityName === "rice"
        ? "storage-shrinkage-rice-cag"
        : commodityName === "wheat"
          ? "storage-shrinkage-wheat-cag"
          : undefined;

    if (shrinkageAssumptionId === undefined) {
      throw new RouteEconomicsError(
        "SHRINKAGE_UNSUPPORTED",
        "No sourced storage-shrinkage assumption supports this commodity",
        {
          commodityId: commodity.id,
          commodityName: commodity.name,
          supportedCommodities: ["Rice", "Wheat"],
        },
      );
    }

    const shrinkage = resolveAssumption(
      shrinkageAssumptionId,
      request.destinationMarketId,
      request.commodityId,
    );
    shrinkageKg = mulDivRound(
      requestedKg,
      shrinkage.assumption.value * request.storageDays,
      10_000 * 365,
    );

    invariant(
      shrinkageKg <= requestedKg,
      "Shrinkage cannot exceed the requested quantity",
      { requestedKg, shrinkageKg },
    );

    const amount = mulDivRound(pricePaise, shrinkageKg, 100);
    costLines.push(
      toCostLine(
        shrinkage.assumption,
        amount,
        `${shrinkage.assumption.value} bps/year x ${request.storageDays} day(s) x ${requestedKg} kg / (10,000 x 365); valued at ${pricePaise} paise/quintal.`,
        shrinkage.source,
        chargeTypeForAssumption[shrinkageAssumptionId] ?? shrinkageAssumptionId,
      ),
    );

    if (shrinkage.assumption.value === 0) {
      warnings.push(
        "The selected storage-shrinkage assumption is zero; the quantity-loss line is zero.",
      );
    }
  }

  const sellerBorne = costLines.filter(
    (line) => line.deductedFromSellerNet,
  );
  const buyerBorne = costLines.filter(
    (line) => !line.deductedFromSellerNet,
  );
  const totalSellerBorneCostPaise = sellerBorne.reduce(
    (total, line) => total + line.amountPaise,
    0,
  );
  const totalBuyerBorneCostPaise = buyerBorne.reduce(
    (total, line) => total + line.amountPaise,
    0,
  );

  invariant(
    Number.isSafeInteger(totalSellerBorneCostPaise),
    "Seller-borne cost total exceeds safe integer range",
  );
  invariant(
    Number.isSafeInteger(totalBuyerBorneCostPaise),
    "Buyer-borne cost total exceeds safe integer range",
  );

  const netRealizationPaise =
    grossSaleValuePaise - totalSellerBorneCostPaise;

  if (netRealizationPaise < 0) {
    warnings.push("Estimated seller costs exceed gross sale value; this route projects a loss.");
  }

  const saleableKg = requestedKg - shrinkageKg;
  invariant(saleableKg >= 0, "Saleable quantity cannot be negative");
  invariant(
    saleableKg + shrinkageKg === requestedKg,
    "Saleable and shrinkage quantities must add up to the requested quantity",
  );
  invariant(
    grossSaleValuePaise === mulDivRound(pricePaise, requestedKg, 100),
    "Gross sale value must equal paise per quintal x kilograms / 100",
  );
  invariant(
    netRealizationPaise ===
      grossSaleValuePaise - totalSellerBorneCostPaise,
    "Net realization must equal gross sale value minus seller-borne costs",
  );
  invariant(
    totalSellerBorneCostPaise ===
      sellerBorne.reduce((total, line) => total + line.amountPaise, 0),
    "Seller-borne total must equal the sum of deducted lines",
  );
  invariant(
    totalBuyerBorneCostPaise ===
      buyerBorne.reduce((total, line) => total + line.amountPaise, 0),
    "Buyer-borne total must equal the sum of non-deducted lines",
  );
  invariant(
    costLines.every((line) => line.amountPaise >= 0),
    "Cost lines must be non-negative",
  );
  invariant(
    costLines.every(
      (line) =>
        line.deductedFromSellerNet ===
        (line.payer === "farmer_seller" &&
          line.farmerNetEffect === "deduct"),
    ),
    "Deduction flags must follow registry payer metadata",
  );

  const requestedQuintals = requestedKg / KG_PER_QUINTAL;
  const requestedTonnes = requestedKg / KG_PER_TONNE;
  const saleableQuintals = saleableKg / KG_PER_QUINTAL;
  const saleableTonnes = saleableKg / KG_PER_TONNE;
  const shrinkageQuintals = shrinkageKg / KG_PER_QUINTAL;
  const shrinkageTonnes = shrinkageKg / KG_PER_TONNE;
  const netPerKgPaise = mulDivRound(netRealizationPaise, 1, requestedKg);
  const netPerQuintalPaise = mulDivRound(
    netRealizationPaise,
    KG_PER_QUINTAL,
    requestedKg,
  );
  const netPerTonnePaise = mulDivRound(
    netRealizationPaise,
    KG_PER_TONNE,
    requestedKg,
  );

  invariant(
    Math.abs(requestedQuintals * KG_PER_QUINTAL - requestedKg) < 1e-9,
    "Kilograms and quintals must convert consistently",
    { requestedKg, requestedQuintals },
  );
  invariant(
    Math.abs(requestedTonnes * KG_PER_TONNE - requestedKg) < 1e-9,
    "Kilograms and tonnes must convert consistently",
    { requestedKg, requestedTonnes },
  );
  invariant(
    Math.abs(
      requestedTonnes * QUINTALS_PER_TONNE - requestedQuintals,
    ) < 1e-9,
    "Tonnes and quintals must convert consistently",
    { requestedTonnes, requestedQuintals },
  );
  invariant(
    Math.abs(saleableQuintals + shrinkageQuintals - requestedQuintals) <
      1e-9,
    "Saleable and shrinkage quintals must add up to requested quintals",
  );
  invariant(
    Math.abs(shrinkageTonnes + saleableTonnes - requestedTonnes) < 1e-9,
    "Saleable and shrinkage tonnes must add up to the requested tonnes",
  );

  const result: RouteResult = {
    engineVersion: ROUTE_ENGINE_VERSION,
    origin: originRef,
    destination: marketRef(destinationMarket, destinationLocation),
    commodity: {
      id: commodity.id,
      name: commodity.name,
      ...(commodity.variety === undefined
        ? {}
        : { variety: commodity.variety }),
      unit: commodity.unit,
    },
    quantity: {
      requestedKg,
      requestedQuintals,
      requestedTonnes,
      saleableKg,
      saleableQuintals,
      saleableTonnes,
      shrinkageKg,
      shrinkageQuintals,
      shrinkageTonnes,
    },
    distance: {
      method: routing.source,
      metres: routing.distanceMetres,
      kilometres: routing.distanceMetres / METRES_PER_KILOMETRE,
      ...(routing.source === ROUTE_SOURCE_GREAT_CIRCLE_FALLBACK
        ? { earthRadiusMetres: HAVERSINE_EARTH_RADIUS_METRES }
        : {}),
      provider: routing.provider,
      cacheKey: routing.cacheKey,
      retrievedAt: routing.retrievedAt,
      note:
        routing.source === ROUTE_SOURCE_ROAD_NETWORK
          ? `Road-network distance from ${routing.provider} (${routing.profile}); retrieved ${routing.retrievedAt}.`
          : `Great-circle Haversine fallback distance between validated market coordinates; no road-distance multiplier or routing service is applied.`,
    },
    price: {
      observationId: observation.id,
      date: observation.date,
      grade: observation.grade,
      field: selection.field,
      paisePerQtl: pricePaise,
      sourceId: source.id,
      sourceTitle: source.dataset,
    },
    grossSaleValuePaise,
    costLines,
    totalSellerBorneCostPaise,
    totalBuyerBorneCostPaise,
    netRealizationPaise,
    netPerKg: {
      roundedPaise: netPerKgPaise,
      unit: "paise_per_kg",
      exactRupees: exactRupeesPerUnit(netRealizationPaise, requestedKg, 1),
    },
    netPerQuintal: {
      roundedPaise: netPerQuintalPaise,
      unit: "paise_per_quintal",
      exactRupees: exactRupeesPerUnit(
        netRealizationPaise,
        requestedKg,
        KG_PER_QUINTAL,
      ),
    },
    netPerTonne: {
      roundedPaise: netPerTonnePaise,
      unit: "paise_per_tonne",
      exactRupees: exactRupeesPerUnit(
        netRealizationPaise,
        requestedKg,
        KG_PER_TONNE,
      ),
    },
    currency: "INR",
    moneyUnit: "paise",
    conversions: {
      kilogramsPerQuintal: KG_PER_QUINTAL,
      kilogramsPerTonne: KG_PER_TONNE,
      quintalsPerTonne: QUINTALS_PER_TONNE,
      metresPerKilometre: METRES_PER_KILOMETRE,
    },
    rounding: ROUTE_ROUNDING,
    assumptions: {
      registryVersion: assumptionRegistry.registryVersion,
      used: usedAssumptions,
    },
    warnings,
    economicCoverageStatus:
      "PROVISIONAL",
    unresolvedSellerChargeTypes,
    unresolvedBuyerChargeTypes,
    materialSellerChargesUnresolved:
      unresolvedSellerChargeTypes.length > 0,
    economicCoverageConfidence:
      "medium",
  };

  const parsed = RouteResultSchema.parse(result);

  invariant(
    parsed.netRealizationPaise ===
      parsed.grossSaleValuePaise - parsed.totalSellerBorneCostPaise,
    "Parsed route result violates net-realization conservation",
  );

  return parsed;
}
