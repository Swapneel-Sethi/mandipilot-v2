import { economicsContext } from "./context.ts";
import { reportedMarketCoordinatePrecision, supportedLocationGeneration } from "../geo/market-locations.ts";
import { LOCATION_GENERATED_AT } from "../geo/supplemental-market-locations.ts";
import { z } from "zod";
import marketLocationsJson from "../../data/market-locations.json" with {
  type: "json",
};
import {
  assumptionRegistry,
  LEGACY_ASSUMPTION_PROVENANCE,
  V11_ASSUMPTION_PROVENANCE,
  V12_ASSUMPTION_PROVENANCE,
  V13_ASSUMPTION_PROVENANCE,
} from "./assumptions.ts";
import {
  MAX_ROUTE_QUANTITY_KG,
  MAX_STORAGE_DAYS,
  RouteEconomicsError,
  type RouteResult,
  RouteResultSchema,
  RoutePriceSelectionSchema,
  calculateRouteEconomics,
} from "./route.ts";
import {
  type ResolvedOrigin,
  ResolvedOriginSchema,
  resolveOriginLocation,
} from "../geo/origin.ts";

export const COMPARE_ENGINE_VERSION = "1.0.0" as const;

export const COMPARISON_OBJECTIVE =
  "maximize_seller_net_realization" as const;

export const COMPARISON_TIE_BREAKER_POLICY = [
  "higher_net_realization_paise",
  "higher_net_paise_per_kg",
  "lower_seller_borne_cost_paise",
  "shorter_distance_metres",
  "ascending_destination_market_id",
] as const;

export const EVIDENCE_GRADE_LEVELS = ["high", "medium", "low"] as const;

/**
 * Comparison performs no additional monetary rounding: ranking and tie-break
 * comparisons consume the integer paise totals already produced by the route
 * engine, in exact order.
 */
export const COMPARE_ROUNDING = "none_integer_paise_exact_comparison" as const;

/**
 * Objective and tie-break policy schemas for artifact-bound decision semantics.
 * The values are written from the canonical comparison engine definitions and
 * are later re-verified against those definitions by the artifact verifier.
 */
export const ComparisonObjectiveSchema = z
  .string()
  .min(1)
  .max(200)
  .refine((value) => value.trim() === value, {
    error: "Must not have leading or trailing whitespace",
  });

export type ComparisonObjective = z.infer<
  typeof ComparisonObjectiveSchema
>;

export const ComparisonTieBreakerPolicySchema = z
  .array(z.enum(COMPARISON_TIE_BREAKER_POLICY))
  .length(COMPARISON_TIE_BREAKER_POLICY.length);

export type ComparisonTieBreakerPolicy = z.infer<
  typeof ComparisonTieBreakerPolicySchema
>;

export const EVIDENCE_REASON_CODES = [
  "snapshot_price_observed",
  "explicit_price_grade_selected",
  "unambiguous_single_grade",
  "validated_osm_coordinate_provenance",
  "coordinate_precision_marketplace",
  "coordinate_precision_market_premise",
  "coordinate_precision_town_centroid",
  "coordinate_precision_administrative_area_centroid",
  "distance_estimated_haversine",
  "distance_directly_sourced",
] as const;

export const VERIFICATION_CHECK_IDS = [
  "payload_schema",
  "candidate_set",
  "request_reconciled",
  "recommendation_id",
  "recommendation_exists",
  "recommendation_rank",
  "ranking_policy",
  "snapshot_price_evidence",
  "price_selection_ambiguity",
  "route_arithmetic",
  "buyer_borne_exclusion",
  "coordinate_provenance",
  "snapshot_provenance",
  "assumption_provenance",
  "evidence_grade",
  "recommendation_rationale",
  "recommendation_evidence",
  "unresolved_markets",
] as const;

const nonEmptyString = z
  .string()
  .min(1)
  .max(4_000)
  .refine((value) => value.trim() === value, {
    error: "Must not have leading or trailing whitespace",
  });

const paise = z.int().nonnegative();

const assumptionById = new Map(
  assumptionRegistry.assumptions.map((assumption) => [
    assumption.id,
    assumption,
  ]),
);

function invariant(
  condition: boolean,
  message: string,
  details: Record<string, unknown> = {},
): asserts condition {
  if (!condition) {
    throw new RouteEconomicsError("INVARIANT_VIOLATION", message, details);
  }
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function roundRatio(
  value: number,
  multiplier: number,
  divisor: number,
): number {
  const numerator = BigInt(value) * BigInt(multiplier);
  const absolute = numerator < BigInt(0) ? -numerator : numerator;
  const rounded = (absolute + BigInt(divisor) / BigInt(2)) / BigInt(divisor);
  return Number(numerator < BigInt(0) ? -rounded : rounded);
}

function compareStrings(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

export const ComparisonRequestSchema = z
  .strictObject({
    originMarketId: z.string().min(1).max(200).optional(),
    /**
     * A seller's origin is a geographic location. Supplying a resolved
     * geographic origin removes the requirement that the origin itself be a
     * market with an observation for this commodity.
     */
    origin: ResolvedOriginSchema.optional(),
    commodityId: z.string().min(1).max(200),
  quantityKg: z.int().positive().max(MAX_ROUTE_QUANTITY_KG),
  destinationMarketIds: z
    .array(z.string().min(1).max(200))
    .min(2)
    .max(4)
    .refine((ids) => new Set(ids).size === ids.length, {
      error: "Destination market ids must be unique",
    }),
  storageDays: z.int().nonnegative().max(MAX_STORAGE_DAYS).optional(),
  applyStorageShrinkage: z.boolean().optional(),
  priceSelection: RoutePriceSelectionSchema.optional(),
})
  .refine(
    (request) =>
      (request.originMarketId === undefined) !==
      (request.origin === undefined),
    {
      error:
        "Provide exactly one origin: originMarketId or a resolved geographic origin",
      path: ["origin"],
    },
  );

export type ComparisonRequest = z.input<typeof ComparisonRequestSchema>;
export type ParsedComparisonRequest = z.infer<typeof ComparisonRequestSchema>;

export const EvidenceReasonSchema = z.strictObject({
  code: z.enum(EVIDENCE_REASON_CODES),
  detail: nonEmptyString,
});

export const EvidenceGradeSchema = z.strictObject({
  level: z.enum(EVIDENCE_GRADE_LEVELS),
  reasons: z.array(EvidenceReasonSchema).min(1),
});

export type EvidenceGrade = z.infer<typeof EvidenceGradeSchema>;

export const ComparisonCandidateSchema = z.strictObject({
  rank: z.int().positive(),
  route: RouteResultSchema,
  evidence: EvidenceGradeSchema,
});

export type ComparisonCandidate = z.infer<typeof ComparisonCandidateSchema>;

export const RecommendationSchema = z.strictObject({
  rank: z.literal(1),
  destinationMarketId: z.string().min(1),
  destinationMarketName: z.string().min(1),
  netRealizationPaise: z.int(),
  netPerKgPaise: z.int(),
  totalSellerBorneCostPaise: paise,
  distanceMetres: z.int().nonnegative(),
  pricePaisePerQtl: z.int().positive(),
  priceObservationId: z.string().min(1),
  selectionBasis: z.enum(["highest_net_realization", "tie_breaker"]),
});

export type Recommendation = z.infer<typeof RecommendationSchema>;

export const ComparisonProvenanceSchema = z.strictObject({
  snapshot: z.strictObject({
    schemaVersion: nonEmptyString,
    capturedAt: z.iso.datetime({ offset: true }),
    sourceUpdatedAt: z.iso.datetime({ offset: true }).optional(),
    sha256: z.hash("sha256"),
    rowCount: z.int().nonnegative(),
    marketCount: z.int().nonnegative(),
    commodityCount: z.int().nonnegative(),
    sourceId: nonEmptyString,
    sourceUrl: z.httpUrl(),
    sourceDataset: nonEmptyString,
    sourceCapturedAt: z.iso.datetime({ offset: true }),
    sourceHash: nonEmptyString,
  }),
  marketLocations: z.strictObject({
    schemaVersion: nonEmptyString,
    generatedAt: z.iso.datetime({ offset: true }),
    sourceId: nonEmptyString,
    publisher: nonEmptyString,
    license: nonEmptyString,
    licenseUrl: z.httpUrl(),
    copyrightUrl: z.httpUrl(),
    policyUrl: z.httpUrl(),
    runtimeGeocoding: z.literal(false),
  }),
  assumptions: z.strictObject({
    registryVersion: nonEmptyString,
    publishedAt: z.iso.datetime({ offset: true }),
    currency: z.literal("INR"),
  }),
});

export const ComparisonPayloadSchema = z.strictObject({
  engineVersion: z.literal(COMPARE_ENGINE_VERSION),
  objective: z.literal(COMPARISON_OBJECTIVE),
  tieBreakerPolicy: z.tuple([
    z.literal("higher_net_realization_paise"),
    z.literal("higher_net_paise_per_kg"),
    z.literal("lower_seller_borne_cost_paise"),
    z.literal("shorter_distance_metres"),
    z.literal("ascending_destination_market_id"),
  ]),
  request: ComparisonRequestSchema,
  candidates: z.array(ComparisonCandidateSchema).min(2).max(4),
  recommendedDestinationMarketId: z.string().min(1),
  recommendation: RecommendationSchema,
  evidence: EvidenceGradeSchema,
  provenance: ComparisonProvenanceSchema,
});

export type ComparisonPayload = z.infer<typeof ComparisonPayloadSchema>;

export const VerificationCheckSchema = z.strictObject({
  id: z.enum(VERIFICATION_CHECK_IDS),
  passed: z.boolean(),
  failureReason: z.string().min(1).optional(),
});

export const DecisionVerificationResultSchema = z.strictObject({
  passed: z.boolean(),
  checks: z.array(VerificationCheckSchema).min(1),
  failedCheckIds: z.array(z.string()),
});

export type DecisionVerificationResult = z.infer<
  typeof DecisionVerificationResultSchema
>;

export const ComparisonResultSchema = ComparisonPayloadSchema.extend({
  verification: DecisionVerificationResultSchema,
});

export type ComparisonResult = z.infer<typeof ComparisonResultSchema>;

export type RankingFacts = {
  destinationMarketId: string;
  netRealizationPaise: number;
  netPerKgPaise: number;
  totalSellerBorneCostPaise: number;
  distanceMetres: number;
};

export function compareRankingFacts(
  left: RankingFacts,
  right: RankingFacts,
): number {
  return (
    right.netRealizationPaise - left.netRealizationPaise ||
    right.netPerKgPaise - left.netPerKgPaise ||
    left.totalSellerBorneCostPaise - right.totalSellerBorneCostPaise ||
    left.distanceMetres - right.distanceMetres ||
    compareStrings(left.destinationMarketId, right.destinationMarketId)
  );
}

export function rankingFacts(route: RouteResult): RankingFacts {
  return {
    destinationMarketId: route.destination.id,
    netRealizationPaise: route.netRealizationPaise,
    netPerKgPaise: route.netPerKg.roundedPaise,
    totalSellerBorneCostPaise: route.totalSellerBorneCostPaise,
    distanceMetres: route.distance.metres,
  };
}

function precisionReason(route: RouteResult): z.infer<typeof EvidenceReasonSchema> {
  if (route.destination.coordinatePrecision === "marketplace") {
    return {
      code: "coordinate_precision_marketplace",
      detail: `Destination coordinate is a marketplace-level OpenStreetMap record: ${route.destination.coordinateSourceUrl}.`,
    };
  }
  if (route.destination.coordinatePrecision === "market_premise") {
    return {
      code: "coordinate_precision_market_premise",
      detail: `Destination coordinate is a market-premise OpenStreetMap record: ${route.destination.coordinateSourceUrl}.`,
    };
  }
  if (route.destination.coordinatePrecision === "administrative_area_centroid") {
    return {
      code: "coordinate_precision_administrative_area_centroid",
      detail: `Destination coordinate is an administrative-area centroid, not a market yard or necessarily a town centre. Distance and freight estimates may be substantially imprecise: ${route.destination.coordinateSourceUrl}.`,
    };
  }
  return {
    code: "coordinate_precision_town_centroid",
    detail: `Destination coordinate is a town centroid, so route distance is coarser than a market-premise point: ${route.destination.coordinateSourceUrl}.`,
  };
}

export function buildEvidenceGrade(
  route: RouteResult,
  request: ParsedComparisonRequest,
): EvidenceGrade {
  const explicitGrade = request.priceSelection?.grade !== undefined;
  const reasons: Array<z.infer<typeof EvidenceReasonSchema>> = [
    {
      code: "snapshot_price_observed",
      detail: `Observed snapshot price ${route.price.observationId} dated ${route.price.date} at grade ${route.price.grade}: ${route.price.paisePerQtl} paise per quintal.`,
    },
    explicitGrade
      ? {
          code: "explicit_price_grade_selected",
          detail: `Request explicitly selected grade ${request.priceSelection?.grade ?? route.price.grade}.`,
        }
      : {
          code: "unambiguous_single_grade",
          detail: `The selected destination date exposes one observed grade (${route.price.grade}), so no additional grade selection was required.`,
        },
    {
      code: "validated_osm_coordinate_provenance",
      detail: `Destination coordinate came from ${route.destination.coordinateSource} at ${route.destination.coordinateSourceUrl}, captured ${route.destination.coordinateCapturedAt}.`,
    },
    precisionReason(route),
    route.distance.method === "great_circle_fallback"
      ? {
          code: "distance_estimated_haversine",
          detail: `Distance is an estimated great-circle Haversine value (${route.distance.metres} m); no sourced road-distance factor is applied.`,
        }
      : {
          code: "distance_directly_sourced",
          detail: `Distance is directly sourced by method ${route.distance.method} (${route.distance.metres} m).`,
        },
  ];

  const precise =
    route.destination.coordinatePrecision === "marketplace" ||
    route.destination.coordinatePrecision === "market_premise";
  const directDistance =
    route.distance.method === "road_network";

  let level: (typeof EVIDENCE_GRADE_LEVELS)[number] = "low";
  if (precise && directDistance && explicitGrade) {
    level = "high";
  } else if (precise || directDistance || explicitGrade) {
    level = "medium";
  }

  return { level, reasons };
}

function snapshotProvenance() {
  const source = economicsContext().snapshot.sources[0];
  invariant(
    source !== undefined,
    "Snapshot must include at least one official source",
  );

  return {
    schemaVersion: economicsContext().snapshot.schemaVersion,
    capturedAt: economicsContext().snapshot.metadata.capturedAt,
    ...(economicsContext().snapshot.metadata.sourceUpdatedAt === undefined
      ? {}
      : { sourceUpdatedAt: economicsContext().snapshot.metadata.sourceUpdatedAt }),
    sha256: economicsContext().snapshot.metadata.sha256,
    rowCount: economicsContext().snapshot.metadata.rowCount,
    marketCount: economicsContext().snapshot.metadata.marketCount,
    commodityCount: economicsContext().snapshot.metadata.commodityCount,
    sourceId: source.id,
    sourceUrl: source.url,
    sourceDataset: source.dataset,
    sourceCapturedAt: source.capturedAt,
    sourceHash: source.hash,
  };
}

function locationProvenance() {
  return {
    schemaVersion: marketLocationsJson.schemaVersion,
    generatedAt: LOCATION_GENERATED_AT,
    sourceId: marketLocationsJson.sourceMetadata.id,
    publisher: marketLocationsJson.sourceMetadata.publisher,
    license: marketLocationsJson.sourceMetadata.license,
    licenseUrl: marketLocationsJson.sourceMetadata.licenseUrl,
    copyrightUrl: marketLocationsJson.sourceMetadata.copyrightUrl,
    policyUrl: marketLocationsJson.sourceMetadata.policyUrl,
    runtimeGeocoding: false as const,
  };
}

function assumptionProvenance() {
  return {
    registryVersion: assumptionRegistry.registryVersion,
    publishedAt: assumptionRegistry.publishedAt,
    currency: assumptionRegistry.currency,
  };
}

export async function compareRouteDestinations(
  input: ComparisonRequest,
): Promise<ComparisonResult> {
  const request = ComparisonRequestSchema.parse(input);
  const routes = await Promise.all(
    request.destinationMarketIds.map((destinationMarketId) =>
      calculateRouteEconomics({
        ...(request.origin === undefined
          ? { originMarketId: request.originMarketId }
          : { origin: request.origin }),
        destinationMarketId,
        commodityId: request.commodityId,
        quantityKg: request.quantityKg,
        ...(request.storageDays === undefined
          ? {}
          : { storageDays: request.storageDays }),
        ...(request.applyStorageShrinkage === undefined
          ? {}
          : { applyStorageShrinkage: request.applyStorageShrinkage }),
        ...(request.priceSelection === undefined
          ? {}
          : { priceSelection: request.priceSelection }),
      }),
    ),
  );

  const ranked = [...routes].sort((left, right) =>
    compareRankingFacts(rankingFacts(left), rankingFacts(right)),
  );
  const topNet = ranked[0]?.netRealizationPaise;
  invariant(topNet !== undefined, "Ranking must contain a candidate");
  const tiedAtTop = ranked.some(
    (route, index) =>
      index > 0 && route.netRealizationPaise === topNet,
  );

  const candidates = ranked.map((route, index) => ({
    rank: index + 1,
    route,
    evidence: buildEvidenceGrade(route, request),
  }));
  const recommended = candidates[0];
  invariant(recommended !== undefined, "Ranking must contain a candidate");

  const core: ComparisonPayload = {
    engineVersion: COMPARE_ENGINE_VERSION,
    objective: COMPARISON_OBJECTIVE,
    tieBreakerPolicy: [...COMPARISON_TIE_BREAKER_POLICY],
    request,
    candidates,
    recommendedDestinationMarketId: recommended.route.destination.id,
    recommendation: {
      rank: 1,
      destinationMarketId: recommended.route.destination.id,
      destinationMarketName: recommended.route.destination.name,
      netRealizationPaise: recommended.route.netRealizationPaise,
      netPerKgPaise: recommended.route.netPerKg.roundedPaise,
      totalSellerBorneCostPaise:
        recommended.route.totalSellerBorneCostPaise,
      distanceMetres: recommended.route.distance.metres,
      pricePaisePerQtl: recommended.route.price.paisePerQtl,
      priceObservationId: recommended.route.price.observationId,
      selectionBasis: tiedAtTop ? "tie_breaker" : "highest_net_realization",
    },
    evidence: recommended.evidence,
    provenance: {
      snapshot: snapshotProvenance(),
      marketLocations: locationProvenance(),
      assumptions: assumptionProvenance(),
    },
  };

  const verification = verifyDecisionEvidence(core);
  invariant(
    verification.passed,
    "Comparison produced a result that failed deterministic verification",
    { failedCheckIds: verification.failedCheckIds },
  );

  return ComparisonResultSchema.parse({ ...core, verification });
}

type CheckCollector = {
  add: (id: (typeof VERIFICATION_CHECK_IDS)[number], passed: boolean, reason?: string) => void;
  finish: () => DecisionVerificationResult;
};

function createCheckCollector(): CheckCollector {
  const checks: Array<z.infer<typeof VerificationCheckSchema>> = [];

  return {
    add: (id, passed, reason) => {
      checks.push({
        id,
        passed,
        ...(passed ? {} : { failureReason: reason ?? `Failed check: ${id}` }),
      });
    },
    finish: () => {
      const failedCheckIds = checks
        .filter((check) => !check.passed)
        .map((check) => check.id as string);

      return DecisionVerificationResultSchema.parse({
        passed: failedCheckIds.length === 0,
        checks,
        failedCheckIds,
      });
    },
  };
}

function firstFailure(
  failures: Array<string | undefined>,
): string | undefined {
  return failures.find((failure) => failure !== undefined);
}

function verifyObservation(
  route: RouteResult,
  request: ParsedComparisonRequest,
): string | undefined {
  const observation = economicsContext().observationById.get(route.price.observationId);
  if (observation === undefined) {
    return `Observation ${route.price.observationId} is not in the validated snapshot.`;
  }

  if (observation.marketId !== route.destination.id) {
    return `Observation ${observation.id} belongs to ${observation.marketId}, not ${route.destination.id}.`;
  }
  if (observation.commodityId !== route.commodity.id) {
    return `Observation ${observation.id} commodity does not match route commodity.`;
  }
  if (observation.date !== route.price.date) {
    return `Observation ${observation.id} date does not match route date.`;
  }
  if (observation.grade !== route.price.grade) {
    return `Observation ${observation.id} grade does not match route grade.`;
  }

  if (request.priceSelection?.date === undefined) {
    const latestDate = [
      ...new Set(
        economicsContext().snapshot.priceObservations
          .filter(
            (item) =>
              item.marketId === observation.marketId &&
              item.commodityId === observation.commodityId,
          )
          .map((item) => item.date),
      ),
    ]
      .sort()
      .at(-1);

    if (latestDate !== observation.date) {
      return `Observation ${observation.id} is not the latest snapshot date for ${route.destination.id}.`;
    }
  }

  const fieldKey =
    route.price.field === "min"
      ? "minPaisePerQtl"
      : route.price.field === "max"
        ? "maxPaisePerQtl"
        : "modalPaisePerQtl";

  if (observation[fieldKey] !== route.price.paisePerQtl) {
    return `Observation ${observation.id} ${route.price.field} price does not match the route.`;
  }
  if (observation.sourceId !== route.price.sourceId) {
    return `Observation ${observation.id} source id does not match the route.`;
  }

  const source = economicsContext().sourceById.get(observation.sourceId);
  if (source === undefined) {
    return `Observation ${observation.id} references unknown source ${observation.sourceId}.`;
  }
  if (source.dataset !== route.price.sourceTitle) {
    return `Observation ${observation.id} source title does not match the snapshot source.`;
  }

  return undefined;
}

function verifyArithmetic(route: RouteResult): string | undefined {
  const { requestedKg, saleableKg, shrinkageKg } = route.quantity;
  const gross = roundRatio(
    route.price.paisePerQtl,
    requestedKg,
    100,
  );
  if (gross !== route.grossSaleValuePaise) {
    return `Gross sale value must equal price x kg / 100 for ${route.destination.id}.`;
  }

  const sellerLines = route.costLines.filter(
    (line) => line.deductedFromSellerNet,
  );
  const buyerLines = route.costLines.filter(
    (line) => !line.deductedFromSellerNet,
  );
  const sellerTotal = sellerLines.reduce(
    (total, line) => total + line.amountPaise,
    0,
  );
  const buyerTotal = buyerLines.reduce(
    (total, line) => total + line.amountPaise,
    0,
  );

  if (sellerTotal !== route.totalSellerBorneCostPaise) {
    return `Seller-borne total must equal the sum of deducted lines for ${route.destination.id}.`;
  }
  if (buyerTotal !== route.totalBuyerBorneCostPaise) {
    return `Buyer-borne total must equal the sum of non-deducted lines for ${route.destination.id}.`;
  }
  if (route.netRealizationPaise !== gross - sellerTotal) {
    return `Net realization must equal gross minus seller-borne costs for ${route.destination.id}.`;
  }
  if (
    route.netPerKg.roundedPaise !==
    roundRatio(route.netRealizationPaise, 1, requestedKg)
  ) {
    return `Net paise per kg is inconsistent for ${route.destination.id}.`;
  }
  if (
    route.netPerQuintal.roundedPaise !==
    roundRatio(route.netRealizationPaise, 100, requestedKg)
  ) {
    return `Net paise per quintal is inconsistent for ${route.destination.id}.`;
  }
  if (
    route.netPerTonne.roundedPaise !==
    roundRatio(route.netRealizationPaise, 1_000, requestedKg)
  ) {
    return `Net paise per tonne is inconsistent for ${route.destination.id}.`;
  }
  if (saleableKg + shrinkageKg !== requestedKg) {
    return `Saleable and shrinkage quantity do not reconcile for ${route.destination.id}.`;
  }
  if (route.quantity.shrinkageKg < 0 || route.quantity.saleableKg < 0) {
    return `Route quantities must be non-negative for ${route.destination.id}.`;
  }
  if (
    Math.abs(
      route.distance.kilometres -
        route.distance.metres / route.conversions.metresPerKilometre,
    ) > 1e-9
  ) {
    return `Distance kilometres are inconsistent with metres for ${route.destination.id}.`;
  }
  if (
    route.distance.method === "great_circle_fallback" &&
    route.distance.earthRadiusMetres !== 6_371_008.8
  ) {
    return `Haversine earth radius is inconsistent for ${route.destination.id}.`;
  }
  if (
    route.conversions.kilogramsPerQuintal !== 100 ||
    route.conversions.kilogramsPerTonne !== 1_000 ||
    route.conversions.quintalsPerTonne !== 10 ||
    route.conversions.metresPerKilometre !== 1_000
  ) {
    return `Unit conversion constants are inconsistent for ${route.destination.id}.`;
  }

  const conversionFailures = [
    Math.abs(
      route.quantity.requestedQuintals *
        route.conversions.kilogramsPerQuintal -
        requestedKg,
    ) < 1e-9,
    Math.abs(
      route.quantity.requestedTonnes *
        route.conversions.kilogramsPerTonne -
        requestedKg,
    ) < 1e-9,
    Math.abs(
      route.quantity.requestedTonnes *
        route.conversions.quintalsPerTonne -
        route.quantity.requestedQuintals,
    ) < 1e-9,
  ];
  if (conversionFailures.some((passed) => !passed)) {
    return `Kilogram, quintal, and tonne conversions are inconsistent for ${route.destination.id}.`;
  }

  return undefined;
}

/**
 * A geographic origin is verified against the committed geographic cache
 * rather than against the market location registry. Re-resolving the origin
 * query must reproduce the recorded label, district, coordinates, precision,
 * source URL, capture time, and resolution method exactly, so tampering with
 * any of them fails verification.
 */
function verifyGeographicOriginProvenance(
  origin: ResolvedOrigin,
  locationGeneration: string,
): string | undefined {
  const resolution = resolveOriginLocation(origin.canonicalQuery, { locationGeneration });

  if (resolution.status !== "resolved") {
    return `Origin location ${origin.resolvedLabel} no longer resolves to validated coordinates.`;
  }

  const expected = resolution.origin;
  const comparisons: Array<[string, unknown, unknown]> = [
    ["resolvedLabel", origin.resolvedLabel, expected.resolvedLabel],
    ["district", origin.district, expected.district],
    ["state", origin.state, expected.state],
    ["latitude", origin.latitude, expected.latitude],
    ["longitude", origin.longitude, expected.longitude],
    [
      "coordinatePrecision",
      origin.coordinatePrecision,
      expected.coordinatePrecision,
    ],
    ["source", origin.source, expected.source],
    ["sourceUrl", origin.sourceUrl, expected.sourceUrl],
    ["capturedAt", origin.capturedAt, expected.capturedAt],
    ["resolutionMethod", origin.resolutionMethod, expected.resolutionMethod],
    ["matchedMarketId", origin.matchedMarketId, expected.matchedMarketId],
  ];

  const mismatch = comparisons.find(
    ([, actual, want]) => actual !== want,
  );
  if (mismatch !== undefined) {
    return `Origin ${origin.resolvedLabel} ${mismatch[0]} does not match the validated geographic cache.`;
  }

  return undefined;
}

function verifyCoordinateProvenance(
  role: "origin" | "destination",
  route: RouteResult,
  locationGeneration: string,
): string | undefined {
  if (role === "origin" && "originKind" in route.origin) {
    return verifyGeographicOriginProvenance(route.origin, locationGeneration);
  }

  const market =
    role === "origin" ? route.origin : route.destination;

  if (!("id" in market)) {
    return `${role} market reference is missing a market identity.`;
  }

  const location = economicsContext().locationForGeneration(market.id, locationGeneration);

  if (location === undefined) {
    return `${role} market ${market.id} has no validated coordinate record.`;
  }
  if (
    location.canonicalMarketName !== market.name ||
    location.district !== market.district ||
    location.state !== market.state
  ) {
    return `${role} market ${market.id} coordinate identity does not match the snapshot.`;
  }
  if (
    location.latitude !== market.latitude ||
    location.longitude !== market.longitude
  ) {
    return `${role} market ${market.id} route coordinates do not match the validated registry.`;
  }
  if (location.sourceUrl !== market.coordinateSourceUrl) {
    return `${role} market ${market.id} coordinate source URL does not match the registry.`;
  }
  if (location.source !== market.coordinateSource) {
    return `${role} market ${market.id} coordinate source does not match the registry.`;
  }
  if (reportedMarketCoordinatePrecision(location, locationGeneration) !== market.coordinatePrecision) {
    return `${role} market ${market.id} coordinate precision does not match the registry.`;
  }
  if (location.capturedAt !== market.coordinateCapturedAt) {
    return `${role} market ${market.id} coordinate capture time does not match the registry.`;
  }
  if (
    !Number.isFinite(Date.parse(market.coordinateCapturedAt))
  ) {
    return `${role} market ${market.id} coordinate capture time is invalid.`;
  }

  return undefined;
}

function verifyPriceAmbiguity(
  candidate: ComparisonCandidate,
  request: ParsedComparisonRequest,
): string | undefined {
  const route = candidate.route;
  const observation = economicsContext().observationById.get(route.price.observationId);
  if (observation === undefined) {
    return undefined;
  }

  const grades = new Set(
    economicsContext().snapshot.priceObservations
      .filter(
        (item) =>
          item.marketId === observation.marketId &&
          item.commodityId === observation.commodityId &&
          item.date === observation.date,
      )
      .map((item) => item.grade),
  );

  if (grades.size > 1 && request.priceSelection?.grade === undefined) {
    return `Destination ${route.destination.id} exposes multiple grades (${[...grades].sort().join(", ")}) but the request did not select one.`;
  }

  if (
    request.priceSelection?.grade !== undefined &&
    request.priceSelection.grade !== route.price.grade
  ) {
    return `Requested grade ${request.priceSelection.grade} does not match observed grade ${route.price.grade} for ${route.destination.id}.`;
  }

  if (
    request.priceSelection?.date !== undefined &&
    request.priceSelection.date !== route.price.date
  ) {
    return `Requested price date ${request.priceSelection.date} does not match observed date ${route.price.date} for ${route.destination.id}.`;
  }

  return undefined;
}

function verifyAssumptions(route: RouteResult): string | undefined {
  for (const line of route.costLines) {
    if (line.assumptionId !== "labour-hamali-khamgaon-estimate" && line.assumptionId !== "weighing-tolai-khamgaon-estimate") continue;
    const assumption = assumptionById.get(line.assumptionId);
    const benchmark = assumption ? roundRatio(route.quantity.requestedKg, assumption.value, 100) : 0;
    const applicableSpecificHandling = route.costLines.filter(candidate =>
      candidate.source === "market_schedule" && candidate.deductedFromSellerNet &&
      ["loading-hamali-lasalgaon", "unloading-utarai-lasalgaon", "handling-warai-lasalgaon"].includes(candidate.assumptionId)
    ).reduce((sum, candidate) => sum + candidate.amountPaise, 0);
    const includedHandling = route.costLines.filter(candidate => candidate.deductedFromSellerNet &&
      ["loading-hamali-lasalgaon", "unloading-utarai-lasalgaon", "handling-warai-lasalgaon", "labour-hamali-khamgaon-estimate"].includes(candidate.assumptionId)
    ).reduce((sum, candidate) => sum + candidate.amountPaise, 0);
    const expected = !["1.3.0", "1.4.0"].includes(route.engineVersion) ? benchmark
      : line.assumptionId === "labour-hamali-khamgaon-estimate" ? Math.max(0, benchmark - applicableSpecificHandling)
      : Math.max(0, benchmark - includedHandling);
    if (!assumption || line.source !== "model_assumption" || line.evidenceKind !== "model_assumption" ||
        line.sourceUrl !== assumption.sourceUrl || line.payer !== "farmer_seller" || !line.deductedFromSellerNet ||
        line.amountPaise !== expected ||
        !route.assumptions.used.some(used => used.id === line.assumptionId)) {
      return `Route ${route.destination.id} has an invalid fallback estimate ${line.assumptionId}.`;
    }
  }
  for (const line of route.costLines.filter(item => ["buyer-commission-onion-proxy", "buyer-market-fee-proxy"].includes(item.assumptionId))) {
    const assumption = assumptionById.get(line.assumptionId);
    if (!assumption || line.source !== "model_assumption" || line.evidenceKind !== "model_assumption" ||
        line.sourceUrl !== assumption.sourceUrl || line.payer !== "buyer_trader" || line.deductedFromSellerNet ||
        line.amountPaise !== roundRatio(route.grossSaleValuePaise, assumption.value, 10_000) ||
        !route.assumptions.used.some(used => used.id === line.assumptionId)) {
      return `Route ${route.destination.id} has an invalid buyer estimate ${line.assumptionId}.`;
    }
  }
  const packingLines = route.costLines.filter(line => line.assumptionId === "onion-packing-western-maharashtra-proxy");
  const needsPacking = route.engineVersion === "1.4.0" && route.destination.state === "Maharashtra" && route.commodity.name.trim().toLowerCase() === "onion";
  if (packingLines.length !== (needsPacking ? 1 : 0)) return `Route ${route.destination.id} has incorrect onion bag estimate coverage.`;
  for (const line of packingLines) {
    const assumption = assumptionById.get(line.assumptionId);
    if (!assumption || line.source !== "model_assumption" || line.evidenceKind !== "model_assumption" || line.chargeType !== "packing_material" ||
        line.sourceUrl !== assumption.sourceUrl || line.payer !== "farmer_seller" || !line.deductedFromSellerNet ||
        line.amountPaise !== roundRatio(route.quantity.requestedKg, assumption.value, 100) ||
        !route.assumptions.used.some(used => used.id === line.assumptionId)) return `Route ${route.destination.id} has an invalid onion bag estimate.`;
  }
  for (const used of route.assumptions.used) {
    const assumption = assumptionById.get(used.id);
    if (assumption === undefined) {
      return `Route ${route.destination.id} used unknown assumption ${used.id}.`;
    }
    if (assumption.version !== used.version) {
      return `Route ${route.destination.id} used assumption ${used.id} version ${used.version}, registry has ${assumption.version}.`;
    }
  }
  return undefined;
}

function verifyRecommendationRationale(
  payload: ComparisonPayload,
): string | undefined {
  const candidate = payload.candidates.find(
    (item) =>
      item.route.destination.id ===
      payload.recommendedDestinationMarketId,
  );
  if (candidate === undefined) {
    return "Recommended destination is absent from candidates.";
  }

  const route = candidate.route;
  const recommendation = payload.recommendation;
  const netTies = payload.candidates.filter(
    (item) =>
      item.route.netRealizationPaise === route.netRealizationPaise,
  );

  const comparisons: Array<[string, unknown, unknown]> = [
    [
      "destinationMarketId",
      recommendation.destinationMarketId,
      route.destination.id,
    ],
    [
      "destinationMarketName",
      recommendation.destinationMarketName,
      route.destination.name,
    ],
    [
      "netRealizationPaise",
      recommendation.netRealizationPaise,
      route.netRealizationPaise,
    ],
    [
      "netPerKgPaise",
      recommendation.netPerKgPaise,
      route.netPerKg.roundedPaise,
    ],
    [
      "totalSellerBorneCostPaise",
      recommendation.totalSellerBorneCostPaise,
      route.totalSellerBorneCostPaise,
    ],
    [
      "distanceMetres",
      recommendation.distanceMetres,
      route.distance.metres,
    ],
    [
      "pricePaisePerQtl",
      recommendation.pricePaisePerQtl,
      route.price.paisePerQtl,
    ],
    [
      "priceObservationId",
      recommendation.priceObservationId,
      route.price.observationId,
    ],
    ["rank", recommendation.rank, candidate.rank],
    [
      "selectionBasis",
      recommendation.selectionBasis,
      netTies.length > 1 ? "tie_breaker" : "highest_net_realization",
    ],
  ];

  const mismatch = comparisons.find(
    ([, actual, expected]) => actual !== expected,
  );
  if (mismatch !== undefined) {
    return `Recommendation ${mismatch[0]} is not supported by the ranked candidate.`;
  }
  if (candidate.rank !== 1) {
    return "Recommended candidate does not rank first.";
  }

  return undefined;
}

function originMatchesRequest(
  origin: RouteResult["origin"],
  request: ParsedComparisonRequest,
): boolean {
  if (request.origin !== undefined) {
    if (!("originKind" in origin)) {
      return false;
    }
    return (
      origin.canonicalQuery === request.origin.canonicalQuery &&
      origin.latitude === request.origin.latitude &&
      origin.longitude === request.origin.longitude &&
      origin.resolvedLabel === request.origin.resolvedLabel &&
      origin.district === request.origin.district &&
      origin.state === request.origin.state &&
      origin.sourceUrl === request.origin.sourceUrl &&
      origin.capturedAt === request.origin.capturedAt &&
      origin.resolutionMethod === request.origin.resolutionMethod &&
      origin.coordinatePrecision === request.origin.coordinatePrecision
    );
  }

  if ("originKind" in origin) {
    return false;
  }

  return origin.id === request.originMarketId;
}

function originRequestFailure(
  request: ParsedComparisonRequest,
  locationGeneration: string,
): string | undefined {
  if (request.origin !== undefined) {
    const resolution = resolveOriginLocation(request.origin.canonicalQuery, { locationGeneration });
    if (resolution.status !== "resolved") {
      return `Request origin ${request.origin.resolvedLabel} does not resolve to validated coordinates.`;
    }
    if (resolution.origin.resolvedLabel !== request.origin.resolvedLabel) {
      return `Request origin ${request.origin.resolvedLabel} does not match the resolved location ${resolution.origin.resolvedLabel}.`;
    }
    return undefined;
  }

  const originMarketId = request.originMarketId;
  if (originMarketId === undefined) {
    return "Request origin is missing.";
  }

  return economicsContext().marketById.has(originMarketId)
    ? undefined
    : `Request origin ${originMarketId} is not in the snapshot.`;
}

export function verifyDecisionEvidence(
  input: unknown,
): DecisionVerificationResult {
  const collector = createCheckCollector();

  if (typeof input !== "object" || input === null) {
    collector.add(
      "payload_schema",
      false,
      "Comparison payload must be an object.",
    );
    return collector.finish();
  }

  const payloadInput = {
    ...(input as Record<string, unknown>),
  };
  delete payloadInput.verification;
  const parsed = ComparisonPayloadSchema.safeParse(payloadInput);

  if (!parsed.success) {
    collector.add(
      "payload_schema",
      false,
      parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "payload"}: ${issue.message}`)
        .join("; "),
    );
    return collector.finish();
  }

  collector.add("payload_schema", true);
  const payload = parsed.data;

  collector.add(
    "candidate_set",
    payload.candidates.length >= 2 &&
      payload.candidates.length <= 4 &&
      payload.candidates.length ===
        payload.request.destinationMarketIds.length &&
      payload.candidates.every((candidate) =>
        payload.request.destinationMarketIds.includes(
          candidate.route.destination.id,
        ),
      ) &&
      new Set(
        payload.candidates.map((candidate) => candidate.route.destination.id),
      ).size === payload.candidates.length,
    "Candidate set must contain every requested destination exactly once, with 2 to 4 unique markets.",
  );

  const requestFailures = payload.candidates.flatMap((candidate) => {
    const route = candidate.route;
    return [
      originMatchesRequest(route.origin, payload.request)
        ? undefined
        : `Candidate ${route.destination.id} origin does not match the request.`,
      route.destination.id ===
      payload.request.destinationMarketIds.find(
        (id) => id === route.destination.id,
      )
        ? undefined
        : `Candidate ${route.destination.id} is not a requested destination.`,
      route.commodity.id === payload.request.commodityId
        ? undefined
        : `Candidate ${route.destination.id} commodity does not match the request.`,
      route.quantity.requestedKg === payload.request.quantityKg
        ? undefined
        : `Candidate ${route.destination.id} quantity does not match the request.`,
      route.price.field ===
      (payload.request.priceSelection?.field ?? "modal")
        ? undefined
        : `Candidate ${route.destination.id} price field does not match the request.`,
    ];
  });
  const requestMarketFailures = [
    originRequestFailure(payload.request, payload.provenance.marketLocations.generatedAt),
    economicsContext().commodityById.has(payload.request.commodityId)
      ? undefined
      : `Request commodity ${payload.request.commodityId} is not in the snapshot.`,
    ...payload.request.destinationMarketIds.map((marketId) =>
      economicsContext().marketById.has(marketId)
        ? undefined
        : `Requested destination ${marketId} is not in the snapshot.`,
    ),
  ];
  collector.add(
    "request_reconciled",
    requestFailures.every((failure) => failure === undefined) &&
      requestMarketFailures.every((failure) => failure === undefined),
    firstFailure(requestMarketFailures) ??
      firstFailure(requestFailures),
  );

  collector.add(
    "recommendation_id",
    payload.recommendedDestinationMarketId.length > 0,
    "Recommended destination id must be non-empty.",
  );

  const recommendedCandidate = payload.candidates.find(
    (candidate) =>
      candidate.route.destination.id ===
      payload.recommendedDestinationMarketId,
  );
  collector.add(
    "recommendation_exists",
    recommendedCandidate !== undefined,
    "Recommended destination does not exist in the candidate set.",
  );

  collector.add(
    "recommendation_rank",
    recommendedCandidate?.rank === 1 &&
      payload.recommendation.rank === 1,
    "Recommended candidate must rank first.",
  );

  const sorted = [...payload.candidates].sort((left, right) =>
    compareRankingFacts(
      rankingFacts(left.route),
      rankingFacts(right.route),
    ),
  );
  const rankingFailures = sorted.flatMap((candidate, index) => [
    candidate.rank === index + 1
      ? undefined
      : `Candidate ${candidate.route.destination.id} has rank ${candidate.rank}, expected ${index + 1}.`,
    candidate.route.destination.id ===
    payload.candidates[index]?.route.destination.id
      ? undefined
      : `Ranked candidate order is not deterministic at position ${index + 1}.`,
  ]);
  collector.add(
    "ranking_policy",
    rankingFailures.every((failure) => failure === undefined) &&
      payload.recommendedDestinationMarketId ===
        sorted[0]?.route.destination.id,
    firstFailure(rankingFailures) ??
      (payload.recommendedDestinationMarketId ===
      sorted[0]?.route.destination.id
        ? undefined
        : "Recommended destination is not the top-ranked candidate."),
  );

  const priceFailures = payload.candidates.map((candidate) =>
    verifyObservation(candidate.route, payload.request),
  );
  collector.add(
    "snapshot_price_evidence",
    priceFailures.every((failure) => failure === undefined),
    firstFailure(priceFailures),
  );

  const ambiguityFailures = payload.candidates.map((candidate) =>
    verifyPriceAmbiguity(candidate, payload.request),
  );
  collector.add(
    "price_selection_ambiguity",
    ambiguityFailures.every((failure) => failure === undefined),
    firstFailure(ambiguityFailures),
  );

  const arithmeticFailures = payload.candidates.map((candidate) =>
    verifyArithmetic(candidate.route),
  );
  collector.add(
    "route_arithmetic",
    arithmeticFailures.every((failure) => failure === undefined),
    firstFailure(arithmeticFailures),
  );

  const buyerFailures = payload.candidates.flatMap((candidate) => {
    const route = candidate.route;
    return route.costLines.flatMap((line) => {
      const expectedDeduction =
        line.payer === "farmer_seller" &&
        line.farmerNetEffect === "deduct";
      return [
        line.deductedFromSellerNet === expectedDeduction
          ? undefined
          : `Cost line ${line.assumptionId} deduction flag contradicts payer metadata for ${route.destination.id}.`,
        line.payer === "buyer_trader" &&
        line.deductedFromSellerNet
          ? `Buyer-borne cost ${line.assumptionId} was deducted from seller net for ${route.destination.id}.`
          : undefined,
      ];
    });
  });
  collector.add(
    "buyer_borne_exclusion",
    buyerFailures.every((failure) => failure === undefined),
    firstFailure(buyerFailures),
  );

  const locationGeneration = payload.provenance.marketLocations.generatedAt;
  const coordinateFailures = payload.candidates.flatMap((candidate) => [
    verifyCoordinateProvenance("origin", candidate.route, locationGeneration),
    verifyCoordinateProvenance("destination", candidate.route, locationGeneration),
  ]);
  collector.add(
    "coordinate_provenance",
    coordinateFailures.every((failure) => failure === undefined),
    firstFailure(coordinateFailures),
  );

  const coordinatesExisted = payload.candidates.every(({ route }) =>
    [route.destination, ...("originKind" in route.origin ? [] : [route.origin])].every(
      market => {
        const availableAt = economicsContext().locationAvailableAtByMarketId.get(market.id);
        return availableAt !== undefined &&
          Date.parse(market.coordinateCapturedAt) <= Date.parse(locationGeneration) &&
          Date.parse(availableAt) <= Date.parse(locationGeneration);
      },
    ),
  );
  collector.add(
    "snapshot_provenance",
    sameJson(payload.provenance.snapshot, snapshotProvenance()) &&
      supportedLocationGeneration(locationGeneration, LOCATION_GENERATED_AT) &&
      coordinatesExisted &&
      sameJson(
        payload.provenance.marketLocations,
        { ...locationProvenance(), generatedAt: locationGeneration },
      ),
    "Snapshot or coordinate provenance metadata does not match the validated registries.",
  );

  const assumptionFailures = payload.candidates.map((candidate) =>
    verifyAssumptions(candidate.route),
  );
  collector.add(
    "assumption_provenance",
    assumptionFailures.every((failure) => failure === undefined) &&
      sameJson(
        payload.provenance.assumptions,
        payload.candidates.every(candidate => candidate.route.engineVersion === "1.0.0") ? LEGACY_ASSUMPTION_PROVENANCE : payload.candidates.every(candidate => candidate.route.engineVersion === "1.1.0") ? V11_ASSUMPTION_PROVENANCE : payload.candidates.every(candidate => candidate.route.engineVersion === "1.2.0") ? V12_ASSUMPTION_PROVENANCE : payload.candidates.every(candidate => candidate.route.engineVersion === "1.3.0") ? V13_ASSUMPTION_PROVENANCE : assumptionProvenance(),
      ),
    firstFailure(assumptionFailures) ??
      "Assumption provenance metadata does not match the validated registry.",
  );

  const evidenceFailures = payload.candidates.flatMap((candidate) => {
    const expected = buildEvidenceGrade(candidate.route, payload.request);
    return sameJson(candidate.evidence, expected)
      ? []
      : [
          `Evidence grade for ${candidate.route.destination.id} does not match observable route evidence.`,
        ];
  });
  collector.add(
    "evidence_grade",
    evidenceFailures.every((failure) => failure === undefined),
    firstFailure(evidenceFailures),
  );

  const rationaleFailure = verifyRecommendationRationale(payload);
  collector.add(
    "recommendation_rationale",
    rationaleFailure === undefined,
    rationaleFailure,
  );

  collector.add(
    "recommendation_evidence",
    recommendedCandidate !== undefined &&
      sameJson(payload.evidence, recommendedCandidate.evidence),
    "Comparison evidence must equal the recommended candidate evidence.",
  );

  const unresolvedFailures = [
    ...payload.request.destinationMarketIds.map((marketId) =>
      economicsContext().locationByMarketId.has(marketId)
        ? undefined
        : `Destination ${marketId} is unresolved and cannot be compared.`,
    ),
    payload.request.origin === undefined
      ? economicsContext().locationByMarketId.has(payload.request.originMarketId ?? "")
        ? undefined
        : `Origin ${payload.request.originMarketId} is unresolved.`
      : undefined,
    ...payload.candidates.map((candidate) =>
      economicsContext().locationByMarketId.has(candidate.route.destination.id)
        ? undefined
        : `Candidate destination ${candidate.route.destination.id} is unresolved.`,
    ),
  ];
  collector.add(
    "unresolved_markets",
    unresolvedFailures.every((failure) => failure === undefined),
    firstFailure(unresolvedFailures),
  );

  return collector.finish();
}

export function verifyComparisonResult(
  input: unknown,
): DecisionVerificationResult {
  return verifyDecisionEvidence(input);
}
