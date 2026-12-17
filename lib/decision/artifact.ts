import { economicsContext } from "../economics/context.ts";
import { supportedLocationGeneration } from "../geo/market-locations.ts";
import { LOCATION_GENERATED_AT } from "../geo/supplemental-market-locations.ts";
import { createHash } from "node:crypto";
import { z, ZodError } from "zod";
import marketLocationsJson from "../../data/market-locations.json" with {
  type: "json",
};
import { assumptionRegistry, LEGACY_ASSUMPTION_PROVENANCE, V11_ASSUMPTION_PROVENANCE, V12_ASSUMPTION_PROVENANCE, V13_ASSUMPTION_PROVENANCE } from "../economics/assumptions.ts";
import {
  COMPARISON_OBJECTIVE,
  COMPARISON_TIE_BREAKER_POLICY,
  COMPARE_ENGINE_VERSION,
  COMPARE_ROUNDING,
  ComparisonCandidateSchema,
  ComparisonObjectiveSchema,
  ComparisonProvenanceSchema,
  ComparisonRequestSchema,
  ComparisonResultSchema,
  ComparisonTieBreakerPolicySchema,
  DecisionVerificationResultSchema,
  EvidenceGradeSchema,
  RecommendationSchema,
  compareRankingFacts,
  rankingFacts,
  verifyDecisionEvidence,
} from "../economics/compare.ts";
import {
  ROUTE_ENGINE_VERSION,
  SUPPORTED_ROUTE_ENGINE_VERSIONS,
  ROUTE_ROUNDING,
  type RouteResult,
  type RouteCostLine,
} from "../economics/route.ts";
import {
  SCENARIO_BREAK_EVEN_FREIGHT_POLICY,
  SCENARIO_BREAK_EVEN_PRICE_POLICY,
  SCENARIO_ENGINE_VERSION,
  SCENARIO_ROUNDING,
} from "../economics/scenario.ts";
import {
  MarketRepositoryError,
} from "../market/repository.ts";
import { resolveOriginLocation } from "../geo/origin.ts";

export const DECISION_ARTIFACT_VERSION = "1.1.0" as const;
export const DECISION_ARTIFACT_GENERATOR = "mandipilot-v2" as const;
export const DECISION_ID_VERSION = "1" as const;
export const DECISION_ID_PREFIX = "mpd1" as const;
export const DECISION_ID_ALGORITHM = "sha256" as const;

const DECISION_ID_PATTERN = /^mpd1_[A-Za-z0-9_-]{43}$/;

export const SCENARIO_AVAILABILITY_STATUS =
  "available_not_attached" as const;

export const SCENARIO_SUPPORTED_OVERRIDES = [
  "destination_price",
  "freight_rate",
  "storage_days",
] as const;

export const DECISION_ARTIFACT_ERROR_CODES = [
  "INVALID_ARTIFACT",
  "INVALID_DECISION_ID",
  "VERIFICATION_FAILED",
] as const;

export type DecisionArtifactErrorCode =
  (typeof DECISION_ARTIFACT_ERROR_CODES)[number];

export class DecisionArtifactError extends Error {
  readonly code: DecisionArtifactErrorCode;
  readonly details: Record<string, unknown>;

  constructor(
    code: DecisionArtifactErrorCode,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "DecisionArtifactError";
    this.code = code;
    this.details = details;
  }
}

export const ARTIFACT_VERIFICATION_CHECK_IDS = [
  "artifact_schema",
  "artifact_version",
  "decision_id_format",
  "decision_id_recomputed",
  "decision_policy",
  "request_reconciled",
  "referenced_markets",
  "referenced_commodity",
  "referenced_price_evidence",
  "ranking_consistency",
  "recommendation_present",
  "recommendation_consistent",
  "economics_summary",
  "economics_invariants",
  "provenance_references",
  "snapshot_provenance",
  "evidence_verification",
  "evidence_verification_consistent",
  "scenario_availability",
] as const;

export type ArtifactVerificationCheckId =
  (typeof ARTIFACT_VERIFICATION_CHECK_IDS)[number];

const nonEmptyString = z
  .string()
  .min(1)
  .max(4_000)
  .refine((value) => value.trim() === value, {
    error: "Must not have leading or trailing whitespace",
  });

const paise = z.int().nonnegative();

export const DecisionIdSchema = z
  .string()
  .regex(DECISION_ID_PATTERN, {
    error: "Decision id must match mpd1_ followed by 43 base64url characters",
  });

export const DecisionArtifactMetadataSchema = z.strictObject({
  createdAt: z.iso.datetime({ offset: true }),
  generator: z.literal(DECISION_ARTIFACT_GENERATOR),
  identityVersion: z.literal(DECISION_ID_VERSION),
});

export const DecisionEconomicsSummarySchema = z.strictObject({
  currency: z.literal("INR"),
  moneyUnit: z.literal("paise"),
  candidateCount: z.int().min(2).max(4),
  requestedKg: z.int().positive(),
  grossSaleValuePaise: paise,
  totalSellerBorneCostPaise: paise,
  totalBuyerBorneCostPaise: paise,
  netRealizationPaise: z.int(),
  netPerKgPaise: z.int(),
  netPerQuintalPaise: z.int(),
  netPerTonnePaise: z.int(),
  distanceMetres: z.int().nonnegative(),
  calculation: z.strictObject({
    routeEngineVersion: z.enum(SUPPORTED_ROUTE_ENGINE_VERSIONS),
    comparisonEngineVersion: z.literal(COMPARE_ENGINE_VERSION),
    scenarioEngineVersion: z.literal(SCENARIO_ENGINE_VERSION),
    assumptionRegistryVersion: nonEmptyString,
    rounding: z.strictObject({
      routeMonetaryRounding: z.literal(ROUTE_ROUNDING),
      comparisonOrderingRounding: z.literal(COMPARE_ROUNDING),
      scenarioDeltaRounding: z.literal(SCENARIO_ROUNDING),
      scenarioRouteRecalculationRounding: z.literal(ROUTE_ROUNDING),
      scenarioBreakEvenPricePolicy: z.literal(
        SCENARIO_BREAK_EVEN_PRICE_POLICY,
      ),
      scenarioBreakEvenFreightPolicy: z.literal(
        SCENARIO_BREAK_EVEN_FREIGHT_POLICY,
      ),
    }),
  }),
});

export type DecisionEconomicsSummary = z.infer<
  typeof DecisionEconomicsSummarySchema
>;

export const ScenarioAvailabilitySchema = z.strictObject({
  engineVersion: z.literal(SCENARIO_ENGINE_VERSION),
  status: z.literal(SCENARIO_AVAILABILITY_STATUS),
  requiresValidatedRoute: z.literal(true),
  supportedOverrides: z.tuple([
    z.literal("destination_price"),
    z.literal("freight_rate"),
    z.literal("storage_days"),
  ]),
});

export type ScenarioAvailability = z.infer<
  typeof ScenarioAvailabilitySchema
>;

export const DecisionArtifactCoreSchema = z.strictObject({
  artifactVersion: z.literal(DECISION_ARTIFACT_VERSION),
  request: ComparisonRequestSchema,
  rankedCandidates: z.array(ComparisonCandidateSchema).min(2).max(4),
  recommendation: RecommendationSchema,
  evidence: EvidenceGradeSchema,
  verification: DecisionVerificationResultSchema,
  provenance: ComparisonProvenanceSchema,
  economicsSummary: DecisionEconomicsSummarySchema,
  scenarioAvailability: ScenarioAvailabilitySchema,
  objective: ComparisonObjectiveSchema,
  tieBreakerPolicy: ComparisonTieBreakerPolicySchema,
});

export type DecisionArtifactCore = z.infer<
  typeof DecisionArtifactCoreSchema
>;

export const DecisionArtifactSchema = z.strictObject({
  artifactVersion: z.literal(DECISION_ARTIFACT_VERSION),
  decisionId: DecisionIdSchema,
  metadata: DecisionArtifactMetadataSchema,
  request: ComparisonRequestSchema,
  rankedCandidates: z.array(ComparisonCandidateSchema).min(2).max(4),
  recommendation: RecommendationSchema,
  evidence: EvidenceGradeSchema,
  verification: DecisionVerificationResultSchema,
  provenance: ComparisonProvenanceSchema,
  economicsSummary: DecisionEconomicsSummarySchema,
  scenarioAvailability: ScenarioAvailabilitySchema,
  objective: ComparisonObjectiveSchema,
  tieBreakerPolicy: ComparisonTieBreakerPolicySchema,
});

export type DecisionArtifact = z.infer<typeof DecisionArtifactSchema>;

export const ArtifactVerificationCheckSchema = z.strictObject({
  id: z.enum(ARTIFACT_VERIFICATION_CHECK_IDS),
  passed: z.boolean(),
  failureReason: z.string().min(1).optional(),
});

export const ArtifactVerificationResultSchema = z.strictObject({
  passed: z.boolean(),
  decisionId: z.string(),
  checks: z.array(ArtifactVerificationCheckSchema).min(1),
  failedCheckIds: z.array(z.string()),
});

export type ArtifactVerificationResult = z.infer<
  typeof ArtifactVerificationResultSchema
>;

export type DecodedDecisionId = {
  id: string;
  version: typeof DECISION_ID_VERSION;
  algorithm: typeof DECISION_ID_ALGORITHM;
  digestBase64Url: string;
  digestHex: string;
};

export type CreateDecisionArtifactInput = {
  comparison: unknown;
  createdAt?: string;
};

function compareText(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function zodIssues(error: ZodError) {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join("."),
    code: issue.code,
    message: issue.message,
  }));
}

function canonicalizeValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalizeValue).join(",")}]`;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const entries: string[] = [];
    for (const key of Object.keys(record).sort(compareText)) {
      entries.push(
        `${JSON.stringify(key)}:${canonicalizeValue(record[key])}`,
      );
    }
    return `{${entries.join(",")}}`;
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new DecisionArtifactError(
        "INVALID_ARTIFACT",
        "Decision identity cannot contain non-finite numbers",
        { value },
      );
    }
    return JSON.stringify(value);
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  throw new DecisionArtifactError(
    "INVALID_ARTIFACT",
    `Decision identity cannot contain values of type ${typeof value}`,
  );
}

/**
 * Removes the artifact envelope (decision id and creation metadata) so the
 * same artifact or bare core always yields the same canonical identity. The
 * identity deliberately excludes creation metadata, timestamps, and the id
 * itself, because those are not decision evidence.
 */
function stripArtifactEnvelope(
  value: Record<string, unknown>,
): Record<string, unknown> {
  const core = { ...value };
  delete core.decisionId;
  delete core.metadata;
  return core;
}

function normalizeRequest(
  request: z.infer<typeof ComparisonRequestSchema>,
) {
  const priceSelection = request.priceSelection;

  return {
    originMarketId: request.originMarketId,
    // A geographic origin participates in the decision identity only when it
    // is present, so artifacts created from a market origin keep their exact
    // existing canonical form and therefore their existing decision ids.
    ...(request.origin === undefined
      ? {}
      : {
          origin: {
            resolvedLabel: request.origin.resolvedLabel,
            canonicalQuery: request.origin.canonicalQuery,
            district: request.origin.district,
            state: request.origin.state,
            latitude: request.origin.latitude,
            longitude: request.origin.longitude,
            coordinatePrecision: request.origin.coordinatePrecision,
            source: request.origin.source,
            sourceUrl: request.origin.sourceUrl,
            capturedAt: request.origin.capturedAt,
            resolutionMethod: request.origin.resolutionMethod,
            matchedMarketId: request.origin.matchedMarketId ?? null,
          },
        }),
    commodityId: request.commodityId,
    quantityKg: request.quantityKg,
    destinationMarketIds: [...request.destinationMarketIds].sort(
      compareText,
    ),
    storageDays: request.storageDays ?? null,
    applyStorageShrinkage: request.applyStorageShrinkage ?? null,
    priceSelection:
      priceSelection === undefined
        ? null
        : {
            field: priceSelection.field,
            date: priceSelection.date ?? null,
            grade: priceSelection.grade ?? null,
          },
  };
}

export function canonicalizeDecisionIdentity(
  input: unknown,
): string {
  const identityInput =
    typeof input === "object" && input !== null
      ? stripArtifactEnvelope(input as Record<string, unknown>)
      : input;

  const parsed = DecisionArtifactCoreSchema.safeParse(identityInput);
  if (!parsed.success) {
    throw new DecisionArtifactError(
      "INVALID_ARTIFACT",
      "Decision identity input failed schema validation",
      { issues: zodIssues(parsed.error) },
    );
  }

  const core = parsed.data;
  return canonicalizeValue({
    artifactVersion: core.artifactVersion,
    request: normalizeRequest(core.request),
    rankedCandidates: core.rankedCandidates,
    recommendation: core.recommendation,
    evidence: core.evidence,
    verification: core.verification,
    provenance: core.provenance,
    economicsSummary: core.economicsSummary,
    scenarioAvailability: core.scenarioAvailability,
    objective: core.objective,
    tieBreakerPolicy: core.tieBreakerPolicy,
  });
}

export function encodeDecisionId(input: unknown): string {
  const canonical = canonicalizeDecisionIdentity(input);
  const digest = createHash(DECISION_ID_ALGORITHM)
    .update(canonical, "utf8")
    .digest("base64url");

  return `${DECISION_ID_PREFIX}_${digest}`;
}

export function decodeDecisionId(id: unknown): DecodedDecisionId {
  if (typeof id !== "string") {
    throw new DecisionArtifactError(
      "INVALID_DECISION_ID",
      "Decision id must be a string",
      { receivedType: typeof id },
    );
  }

  const match = /^mpd(\d+)_([A-Za-z0-9_-]{43})$/.exec(id);
  if (match === null) {
    throw new DecisionArtifactError(
      "INVALID_DECISION_ID",
      "Decision id does not match the mpd1_<43 base64url chars> format",
      { id },
    );
  }

  const version = match[1];
  const digestBase64Url = match[2];
  if (version !== DECISION_ID_VERSION || digestBase64Url === undefined) {
    throw new DecisionArtifactError(
      "INVALID_DECISION_ID",
      `Unsupported decision id version: ${version ?? "unknown"}`,
      { id, supportedVersion: DECISION_ID_VERSION },
    );
  }

  const digestBytes = Buffer.from(digestBase64Url, "base64url");
  if (digestBytes.length !== 32) {
    throw new DecisionArtifactError(
      "INVALID_DECISION_ID",
      "Decision id digest must decode to 32 SHA-256 bytes",
      { id, decodedBytes: digestBytes.length },
    );
  }

  return {
    id,
    version: DECISION_ID_VERSION,
    algorithm: DECISION_ID_ALGORITHM,
    digestBase64Url,
    digestHex: digestBytes.toString("hex"),
  };
}

function expectedScenarioAvailability(): ScenarioAvailability {
  return {
    engineVersion: SCENARIO_ENGINE_VERSION,
    status: SCENARIO_AVAILABILITY_STATUS,
    requiresValidatedRoute: true,
    supportedOverrides: [...SCENARIO_SUPPORTED_OVERRIDES],
  };
}

function buildEconomicsSummary(
  comparison: z.infer<typeof ComparisonResultSchema>,
): DecisionEconomicsSummary {
  const recommended = comparison.candidates.find(
    (candidate) =>
      candidate.route.destination.id ===
      comparison.recommendation.destinationMarketId,
  );

  if (recommended === undefined) {
    throw new DecisionArtifactError(
      "INVALID_ARTIFACT",
      "Comparison recommendation is absent from ranked candidates",
      {
        destinationMarketId:
          comparison.recommendation.destinationMarketId,
      },
    );
  }

  return {
    currency: "INR",
    moneyUnit: "paise",
    candidateCount: comparison.candidates.length,
    requestedKg: comparison.request.quantityKg,
    grossSaleValuePaise: recommended.route.grossSaleValuePaise,
    totalSellerBorneCostPaise:
      recommended.route.totalSellerBorneCostPaise,
    totalBuyerBorneCostPaise:
      recommended.route.totalBuyerBorneCostPaise,
    netRealizationPaise: recommended.route.netRealizationPaise,
    netPerKgPaise: recommended.route.netPerKg.roundedPaise,
    netPerQuintalPaise: recommended.route.netPerQuintal.roundedPaise,
    netPerTonnePaise: recommended.route.netPerTonne.roundedPaise,
    distanceMetres: recommended.route.distance.metres,
    calculation: {
      routeEngineVersion: ROUTE_ENGINE_VERSION,
      comparisonEngineVersion: COMPARE_ENGINE_VERSION,
      scenarioEngineVersion: SCENARIO_ENGINE_VERSION,
      assumptionRegistryVersion: assumptionRegistry.registryVersion,
      rounding: {
        routeMonetaryRounding: ROUTE_ROUNDING,
        comparisonOrderingRounding: COMPARE_ROUNDING,
        scenarioDeltaRounding: SCENARIO_ROUNDING,
        scenarioRouteRecalculationRounding: ROUTE_ROUNDING,
        scenarioBreakEvenPricePolicy: SCENARIO_BREAK_EVEN_PRICE_POLICY,
        scenarioBreakEvenFreightPolicy: SCENARIO_BREAK_EVEN_FREIGHT_POLICY,
      },
    },
  };
}

function buildCore(
  comparison: z.infer<typeof ComparisonResultSchema>,
): DecisionArtifactCore {
  return {
    artifactVersion: DECISION_ARTIFACT_VERSION,
    request: {
      ...comparison.request,
      destinationMarketIds: [
        ...comparison.request.destinationMarketIds,
      ].sort(compareText),
    },
    rankedCandidates: comparison.candidates,
    recommendation: comparison.recommendation,
    evidence: comparison.evidence,
    verification: comparison.verification,
    provenance: comparison.provenance,
    economicsSummary: buildEconomicsSummary(comparison),
    scenarioAvailability: expectedScenarioAvailability(),
    objective: COMPARISON_OBJECTIVE,
    tieBreakerPolicy: [...COMPARISON_TIE_BREAKER_POLICY],
  };
}

export function createDecisionArtifact(
  input: CreateDecisionArtifactInput,
): DecisionArtifact {
  const parsedComparison = ComparisonResultSchema.safeParse(
    input.comparison,
  );
  if (!parsedComparison.success) {
    throw new DecisionArtifactError(
      "INVALID_ARTIFACT",
      "Comparison result failed schema validation",
      { issues: zodIssues(parsedComparison.error) },
    );
  }

  if (!parsedComparison.data.verification.passed) {
    throw new DecisionArtifactError(
      "VERIFICATION_FAILED",
      "Comparison result has not passed deterministic verification",
      {
        failedCheckIds:
          parsedComparison.data.verification.failedCheckIds,
      },
    );
  }

  const createdAt = input.createdAt ?? new Date().toISOString();
  const metadata = DecisionArtifactMetadataSchema.safeParse({
    createdAt,
    generator: DECISION_ARTIFACT_GENERATOR,
    identityVersion: DECISION_ID_VERSION,
  });
  if (!metadata.success) {
    throw new DecisionArtifactError(
      "INVALID_ARTIFACT",
      "Artifact creation metadata is invalid",
      { issues: zodIssues(metadata.error) },
    );
  }

  const core = buildCore(parsedComparison.data);
  const decisionId = encodeDecisionId(core);
  const artifact = DecisionArtifactSchema.parse({
    artifactVersion: core.artifactVersion,
    decisionId,
    metadata: metadata.data,
    request: core.request,
    rankedCandidates: core.rankedCandidates,
    recommendation: core.recommendation,
    evidence: core.evidence,
    verification: core.verification,
    provenance: core.provenance,
    economicsSummary: core.economicsSummary,
    scenarioAvailability: core.scenarioAvailability,
    objective: core.objective,
    tieBreakerPolicy: core.tieBreakerPolicy,
  });

  const verification = verifyDecisionArtifact(artifact);
  if (!verification.passed) {
    throw new DecisionArtifactError(
      "VERIFICATION_FAILED",
      "Created artifact failed deterministic verification",
      { failedCheckIds: verification.failedCheckIds },
    );
  }

  return artifact;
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

function verifyMarketReference(
  market: RouteResult["origin"] | RouteResult["destination"],
  locationGeneration: string,
): string | undefined {
  if ("originKind" in market) {
    const resolution = resolveOriginLocation(market.canonicalQuery, { locationGeneration });
    if (resolution.status !== "resolved") {
      return `Origin location ${market.resolvedLabel} no longer resolves to validated coordinates.`;
    }

    const expected = resolution.origin;
    const comparisons: Array<[string, unknown, unknown]> = [
      ["resolvedLabel", market.resolvedLabel, expected.resolvedLabel],
      ["district", market.district, expected.district],
      ["state", market.state, expected.state],
      ["latitude", market.latitude, expected.latitude],
      ["longitude", market.longitude, expected.longitude],
      [
        "coordinatePrecision",
        market.coordinatePrecision,
        expected.coordinatePrecision,
      ],
      ["sourceUrl", market.sourceUrl, expected.sourceUrl],
      ["capturedAt", market.capturedAt, expected.capturedAt],
      ["resolutionMethod", market.resolutionMethod, expected.resolutionMethod],
      ["matchedMarketId", market.matchedMarketId, expected.matchedMarketId],
    ];

    const mismatch = comparisons.find(([, actual, want]) => actual !== want);
    if (mismatch !== undefined) {
      return `Origin ${market.resolvedLabel} ${mismatch[0]} does not match the validated geographic cache.`;
    }

    return undefined;
  }

  try {
    const stored = economicsContext().repository.getMarketById(market.id);
    if (
      stored.name !== market.name ||
      stored.district !== market.district ||
      stored.state !== market.state
    ) {
      return `Market ${market.id} identity does not match the validated snapshot.`;
    }
  } catch (error) {
    return `Market ${market.id} is not in the validated snapshot: ${String(error)}`;
  }
  return undefined;
}

function verifyCommodityReference(
  commodity: RouteResult["commodity"],
): string | undefined {
  try {
    const stored = economicsContext().repository.getCommodityById(commodity.id);
    if (
      stored.name !== commodity.name ||
      stored.variety !== commodity.variety ||
      stored.unit !== commodity.unit
    ) {
      return `Commodity ${commodity.id} identity does not match the validated snapshot.`;
    }
  } catch (error) {
    return `Commodity ${commodity.id} is not in the validated snapshot: ${String(error)}`;
  }
  return undefined;
}

function verifyPriceReference(
  route: RouteResult,
): string | undefined {
  try {
    const observations = economicsContext().repository.getPriceObservations({
      marketId: route.destination.id,
      commodityId: route.commodity.id,
      date: route.price.date,
      grade: route.price.grade,
    });
    const observation = observations.find(
      (item) => item.id === route.price.observationId,
    );

    if (observation === undefined) {
      return `Observation ${route.price.observationId} is not in the validated snapshot for ${route.destination.id}.`;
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
    if (observation.source.dataset !== route.price.sourceTitle) {
      return `Observation ${observation.id} source title does not match the route.`;
    }
  } catch (error) {
    if (error instanceof MarketRepositoryError) {
      return `Observation ${route.price.observationId} cannot be resolved: ${error.message}`;
    }
    return `Observation ${route.price.observationId} verification failed: ${String(error)}`;
  }

  return undefined;
}

function sumLines(lines: RouteCostLine[]): number {
  return lines.reduce((total, line) => total + line.amountPaise, 0);
}

function verifyRouteArithmetic(route: RouteResult): string | undefined {
  const sellerLines = route.costLines.filter(
    (line) => line.deductedFromSellerNet,
  );
  const buyerLines = route.costLines.filter(
    (line) => !line.deductedFromSellerNet,
  );

  if (sumLines(sellerLines) !== route.totalSellerBorneCostPaise) {
    return `Seller-borne total must equal deducted cost lines for ${route.destination.id}.`;
  }
  if (sumLines(buyerLines) !== route.totalBuyerBorneCostPaise) {
    return `Buyer-borne total must equal non-deducted cost lines for ${route.destination.id}.`;
  }
  if (
    roundRatio(route.price.paisePerQtl, route.quantity.requestedKg, 100) !==
    route.grossSaleValuePaise
  ) {
    return `Gross sale value must equal price x kg / 100 for ${route.destination.id}.`;
  }
  if (
    route.grossSaleValuePaise - route.totalSellerBorneCostPaise !==
    route.netRealizationPaise
  ) {
    return `Net realization must equal gross minus seller-borne costs for ${route.destination.id}.`;
  }
  if (
    route.quantity.saleableKg + route.quantity.shrinkageKg !==
    route.quantity.requestedKg
  ) {
    return `Saleable and shrinkage quantity do not reconcile for ${route.destination.id}.`;
  }
  if (
    route.netPerKg.roundedPaise !==
    roundRatio(route.netRealizationPaise, 1, route.quantity.requestedKg)
  ) {
    return `Net paise per kg is inconsistent for ${route.destination.id}.`;
  }
  if (
    route.netPerQuintal.roundedPaise !==
    roundRatio(
      route.netRealizationPaise,
      100,
      route.quantity.requestedKg,
    )
  ) {
    return `Net paise per quintal is inconsistent for ${route.destination.id}.`;
  }
  if (
    route.netPerTonne.roundedPaise !==
    roundRatio(
      route.netRealizationPaise,
      1_000,
      route.quantity.requestedKg,
    )
  ) {
    return `Net paise per tonne is inconsistent for ${route.destination.id}.`;
  }

  return undefined;
}

function verifyEconomicsSummary(
  artifact: DecisionArtifact,
): string | undefined {
  const recommended = artifact.rankedCandidates.find(
    (candidate) =>
      candidate.route.destination.id ===
      artifact.recommendation.destinationMarketId,
  );
  if (recommended === undefined) {
    return "Recommended destination is absent from ranked candidates.";
  }

  const summary = artifact.economicsSummary;
  const route = recommended.route;
  const comparisons: Array<[string, unknown, unknown]> = [
    ["candidateCount", summary.candidateCount, artifact.rankedCandidates.length],
    ["requestedKg", summary.requestedKg, artifact.request.quantityKg],
    ["grossSaleValuePaise", summary.grossSaleValuePaise, route.grossSaleValuePaise],
    [
      "totalSellerBorneCostPaise",
      summary.totalSellerBorneCostPaise,
      route.totalSellerBorneCostPaise,
    ],
    [
      "totalBuyerBorneCostPaise",
      summary.totalBuyerBorneCostPaise,
      route.totalBuyerBorneCostPaise,
    ],
    ["netRealizationPaise", summary.netRealizationPaise, route.netRealizationPaise],
    ["netPerKgPaise", summary.netPerKgPaise, route.netPerKg.roundedPaise],
    [
      "netPerQuintalPaise",
      summary.netPerQuintalPaise,
      route.netPerQuintal.roundedPaise,
    ],
    [
      "netPerTonnePaise",
      summary.netPerTonnePaise,
      route.netPerTonne.roundedPaise,
    ],
    ["distanceMetres", summary.distanceMetres, route.distance.metres],
    [
      "assumptionRegistryVersion",
      summary.calculation.assumptionRegistryVersion,
      route.assumptions.registryVersion,
    ],
  ];

  const mismatch = comparisons.find(
    ([, actual, expected]) => actual !== expected,
  );
  if (mismatch !== undefined) {
    return `Economics summary ${mismatch[0]} does not match the recommended route.`;
  }

  return undefined;
}

function verifyProvenance(artifact: DecisionArtifact): string | undefined {
  const metadata = economicsContext().repository.getSnapshotMetadata();
  let source;
  try {
    source = economicsContext().repository.getSourceMetadata();
  } catch (error) {
    return `Snapshot source metadata cannot be read: ${String(error)}`;
  }

  const snapshot = artifact.provenance.snapshot;
  const comparisons: Array<[string, unknown, unknown]> = [
    ["schemaVersion", snapshot.schemaVersion, metadata.schemaVersion],
    ["capturedAt", snapshot.capturedAt, metadata.capturedAt],
    ["sourceUpdatedAt", snapshot.sourceUpdatedAt, metadata.sourceUpdatedAt],
    ["sha256", snapshot.sha256, metadata.sha256],
    ["rowCount", snapshot.rowCount, metadata.rowCount],
    ["marketCount", snapshot.marketCount, metadata.marketCount],
    ["commodityCount", snapshot.commodityCount, metadata.commodityCount],
    ["sourceId", snapshot.sourceId, source.id],
    ["sourceUrl", snapshot.sourceUrl, source.url],
    ["sourceDataset", snapshot.sourceDataset, source.dataset],
    ["sourceCapturedAt", snapshot.sourceCapturedAt, source.capturedAt],
    ["sourceHash", snapshot.sourceHash, source.hash],
  ];

  const mismatch = comparisons.find(
    ([, actual, expected]) => actual !== expected,
  );
  if (mismatch !== undefined) {
    return `Snapshot provenance ${mismatch[0]} does not match the validated snapshot.`;
  }

  const assumptions = artifact.provenance.assumptions;
  const expectedAssumptions = artifact.rankedCandidates.every(candidate => candidate.route.engineVersion === "1.0.0")
    ? LEGACY_ASSUMPTION_PROVENANCE : artifact.rankedCandidates.every(candidate => candidate.route.engineVersion === "1.1.0") ? V11_ASSUMPTION_PROVENANCE : artifact.rankedCandidates.every(candidate => candidate.route.engineVersion === "1.2.0") ? V12_ASSUMPTION_PROVENANCE : artifact.rankedCandidates.every(candidate => candidate.route.engineVersion === "1.3.0") ? V13_ASSUMPTION_PROVENANCE : assumptionRegistry;
  const assumptionComparisons: Array<[string, unknown, unknown]> = [
    [
      "registryVersion",
      assumptions.registryVersion,
      expectedAssumptions.registryVersion,
    ],
    ["publishedAt", assumptions.publishedAt, expectedAssumptions.publishedAt],
    ["currency", assumptions.currency, expectedAssumptions.currency],
  ];
  const assumptionMismatch = assumptionComparisons.find(
    ([, actual, expected]) => actual !== expected,
  );
  if (assumptionMismatch !== undefined) {
    return `Assumption provenance ${assumptionMismatch[0]} does not match the validated registry.`;
  }

  const locations = artifact.provenance.marketLocations;
  const locationComparisons: Array<[string, unknown, unknown]> = [
    [
      "schemaVersion",
      locations.schemaVersion,
      marketLocationsJson.schemaVersion,
    ],
    ["generatedAt", supportedLocationGeneration(locations.generatedAt, LOCATION_GENERATED_AT), true],
    [
      "sourceId",
      locations.sourceId,
      marketLocationsJson.sourceMetadata.id,
    ],
    [
      "publisher",
      locations.publisher,
      marketLocationsJson.sourceMetadata.publisher,
    ],
    ["license", locations.license, marketLocationsJson.sourceMetadata.license],
    [
      "licenseUrl",
      locations.licenseUrl,
      marketLocationsJson.sourceMetadata.licenseUrl,
    ],
    [
      "copyrightUrl",
      locations.copyrightUrl,
      marketLocationsJson.sourceMetadata.copyrightUrl,
    ],
    [
      "policyUrl",
      locations.policyUrl,
      marketLocationsJson.sourceMetadata.policyUrl,
    ],
  ];
  const locationMismatch = locationComparisons.find(
    ([, actual, expected]) => actual !== expected,
  );
  if (locationMismatch !== undefined) {
    return `Market location provenance ${locationMismatch[0]} does not match the validated registry.`;
  }

  return undefined;
}

type CheckCollector = {
  add: (
    id: ArtifactVerificationCheckId,
    passed: boolean,
    reason?: string,
  ) => void;
  finish: () => ArtifactVerificationResult;
};

function createCheckCollector(decisionId: string): CheckCollector {
  const checks: Array<z.infer<typeof ArtifactVerificationCheckSchema>> = [];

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

      return ArtifactVerificationResultSchema.parse({
        passed: failedCheckIds.length === 0,
        decisionId,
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

function buildComparisonPayload(artifact: DecisionArtifact) {
  return {
    engineVersion: COMPARE_ENGINE_VERSION,
    objective: COMPARISON_OBJECTIVE,
    tieBreakerPolicy: [...COMPARISON_TIE_BREAKER_POLICY],
    request: artifact.request,
    candidates: artifact.rankedCandidates,
    recommendedDestinationMarketId:
      artifact.recommendation.destinationMarketId,
    recommendation: artifact.recommendation,
    evidence: artifact.evidence,
    provenance: artifact.provenance,
  };
}

function originMatchesArtifactRequest(
  origin: RouteResult["origin"],
  request: DecisionArtifact["request"],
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

export function verifyDecisionArtifact(
  input: unknown,
): ArtifactVerificationResult {
  const parsed = DecisionArtifactSchema.safeParse(input);
  const inputDecisionId =
    typeof input === "object" &&
    input !== null &&
    typeof (input as { decisionId?: unknown }).decisionId === "string"
      ? (input as { decisionId: string }).decisionId
      : "";

  if (!parsed.success) {
    const collector = createCheckCollector(inputDecisionId);
    collector.add(
      "artifact_schema",
      false,
      parsed.error.issues
        .map(
          (issue) =>
            `${issue.path.join(".") || "artifact"}: ${issue.message}`,
        )
        .join("; "),
    );
    return collector.finish();
  }

  const artifact = parsed.data;
  const collector = createCheckCollector(artifact.decisionId);

  collector.add("artifact_schema", true);
  collector.add(
    "artifact_version",
    artifact.artifactVersion === DECISION_ARTIFACT_VERSION,
    "Artifact version must equal the supported artifact version.",
  );

  let idFormatPassed = false;
  try {
    decodeDecisionId(artifact.decisionId);
    idFormatPassed = true;
  } catch {
    idFormatPassed = false;
  }
  collector.add(
    "decision_id_format",
    idFormatPassed,
    "Decision id must be a valid URL-safe mpd1_ SHA-256 identifier.",
  );

  let recomputedId: string | undefined;
  let idRecomputeFailure: string | undefined;
  try {
    recomputedId = encodeDecisionId(artifact);
    if (recomputedId !== artifact.decisionId) {
      idRecomputeFailure = `Decision id does not match the recomputed identity: expected ${recomputedId}.`;
    }
  } catch (error) {
    idRecomputeFailure = `Decision id could not be recomputed: ${String(error)}`;
  }
  collector.add(
    "decision_id_recomputed",
    idRecomputeFailure === undefined,
    idRecomputeFailure,
  );

  const objectiveMatches = artifact.objective === COMPARISON_OBJECTIVE;
  const tieBreakerMatches =
    artifact.tieBreakerPolicy.length ===
      COMPARISON_TIE_BREAKER_POLICY.length &&
    artifact.tieBreakerPolicy.every(
      (step, index) => step === COMPARISON_TIE_BREAKER_POLICY[index],
    );
  collector.add(
    "decision_policy",
    objectiveMatches && tieBreakerMatches,
    objectiveMatches
      ? "Declared tie breaker policy does not match the comparison engine policy."
      : "Declared objective does not match the comparison engine objective.",
  );

  const request = artifact.request;
  const requestFailures = artifact.rankedCandidates.flatMap((candidate) => {
    const route = candidate.route;
    return [
      originMatchesArtifactRequest(route.origin, request)
        ? undefined
        : `Candidate ${route.destination.id} origin does not match the request.`,
      route.commodity.id === request.commodityId
        ? undefined
        : `Candidate ${route.destination.id} commodity does not match the request.`,
      route.quantity.requestedKg === request.quantityKg
        ? undefined
        : `Candidate ${route.destination.id} quantity does not match the request.`,
      route.price.field === (request.priceSelection?.field ?? "modal")
        ? undefined
        : `Candidate ${route.destination.id} price field does not match the request.`,
      request.destinationMarketIds.includes(route.destination.id)
        ? undefined
        : `Candidate ${route.destination.id} is not a requested destination.`,
    ];
  });
  const requestedDestinations = new Set(request.destinationMarketIds);
  const candidateDestinations = new Set(
    artifact.rankedCandidates.map(
      (candidate) => candidate.route.destination.id,
    ),
  );
  collector.add(
    "request_reconciled",
    requestFailures.every((failure) => failure === undefined) &&
      requestedDestinations.size === candidateDestinations.size &&
      [...requestedDestinations].every((id) =>
        candidateDestinations.has(id),
      ),
    firstFailure(requestFailures) ??
      "Candidate destinations must equal the requested destinations.",
  );

  const marketFailures = artifact.rankedCandidates.flatMap(
    (candidate) => [
      verifyMarketReference(candidate.route.origin, artifact.provenance.marketLocations.generatedAt),
      verifyMarketReference(candidate.route.destination, artifact.provenance.marketLocations.generatedAt),
    ],
  );
  collector.add(
    "referenced_markets",
    marketFailures.every((failure) => failure === undefined),
    firstFailure(marketFailures),
  );

  const commodityFailures = artifact.rankedCandidates.map((candidate) =>
    verifyCommodityReference(candidate.route.commodity),
  );
  collector.add(
    "referenced_commodity",
    commodityFailures.every((failure) => failure === undefined),
    firstFailure(commodityFailures),
  );

  const priceFailures = artifact.rankedCandidates.map((candidate) =>
    verifyPriceReference(candidate.route),
  );
  collector.add(
    "referenced_price_evidence",
    priceFailures.every((failure) => failure === undefined),
    firstFailure(priceFailures),
  );

  const rankFailures = artifact.rankedCandidates.flatMap(
    (candidate, index) => [
      candidate.rank === index + 1
        ? undefined
        : `Candidate ${candidate.route.destination.id} has rank ${candidate.rank}, expected ${index + 1}.`,
    ],
  );
  const uniqueDestinationCount = new Set(
    artifact.rankedCandidates.map(
      (candidate) => candidate.route.destination.id,
    ),
  ).size;
  const sortedCandidates = [...artifact.rankedCandidates].sort(
    (left, right) =>
      compareRankingFacts(
        rankingFacts(left.route),
        rankingFacts(right.route),
      ),
  );
  const sortedFailures = sortedCandidates.flatMap(
    (candidate, index) => [
      candidate.route.destination.id ===
      artifact.rankedCandidates[index]?.route.destination.id
        ? undefined
        : `Ranked candidate order is not deterministic at position ${index + 1}.`,
    ],
  );
  collector.add(
    "ranking_consistency",
    rankFailures.every((failure) => failure === undefined) &&
      sortedFailures.every((failure) => failure === undefined) &&
      uniqueDestinationCount === artifact.rankedCandidates.length,
    firstFailure(rankFailures) ??
      firstFailure(sortedFailures) ??
      "Ranked candidates must be unique and ordered deterministically.",
  );

  const recommendedCandidate = artifact.rankedCandidates.find(
    (candidate) =>
      candidate.route.destination.id ===
      artifact.recommendation.destinationMarketId,
  );
  collector.add(
    "recommendation_present",
    recommendedCandidate !== undefined &&
      artifact.recommendation.rank === 1,
    "Recommendation must reference an existing first-ranked candidate.",
  );

  let recommendationFailure: string | undefined;
  if (recommendedCandidate === undefined) {
    recommendationFailure =
      "Recommended destination is absent from ranked candidates.";
  } else {
    const route = recommendedCandidate.route;
    const netTies = artifact.rankedCandidates.filter(
      (candidate) =>
        candidate.route.netRealizationPaise ===
        route.netRealizationPaise,
    );
    const comparisons: Array<[string, unknown, unknown]> = [
      [
        "destinationMarketId",
        artifact.recommendation.destinationMarketId,
        route.destination.id,
      ],
      [
        "destinationMarketName",
        artifact.recommendation.destinationMarketName,
        route.destination.name,
      ],
      [
        "netRealizationPaise",
        artifact.recommendation.netRealizationPaise,
        route.netRealizationPaise,
      ],
      [
        "netPerKgPaise",
        artifact.recommendation.netPerKgPaise,
        route.netPerKg.roundedPaise,
      ],
      [
        "totalSellerBorneCostPaise",
        artifact.recommendation.totalSellerBorneCostPaise,
        route.totalSellerBorneCostPaise,
      ],
      [
        "distanceMetres",
        artifact.recommendation.distanceMetres,
        route.distance.metres,
      ],
      [
        "pricePaisePerQtl",
        artifact.recommendation.pricePaisePerQtl,
        route.price.paisePerQtl,
      ],
      [
        "priceObservationId",
        artifact.recommendation.priceObservationId,
        route.price.observationId,
      ],
      [
        "rank",
        artifact.recommendation.rank,
        recommendedCandidate.rank,
      ],
      [
        "selectionBasis",
        artifact.recommendation.selectionBasis,
        netTies.length > 1
          ? "tie_breaker"
          : "highest_net_realization",
      ],
    ];
    const mismatch = comparisons.find(
      ([, actual, expected]) => actual !== expected,
    );
    recommendationFailure =
      mismatch === undefined
        ? undefined
        : `Recommendation ${mismatch[0]} is not supported by the ranked candidate.`;
  }
  collector.add(
    "recommendation_consistent",
    recommendationFailure === undefined,
    recommendationFailure,
  );

  const summaryFailure = verifyEconomicsSummary(artifact);
  collector.add(
    "economics_summary",
    summaryFailure === undefined,
    summaryFailure,
  );

  const arithmeticFailures = artifact.rankedCandidates.map((candidate) =>
    verifyRouteArithmetic(candidate.route),
  );
  collector.add(
    "economics_invariants",
    arithmeticFailures.every((failure) => failure === undefined) &&
      artifact.economicsSummary.netRealizationPaise ===
        artifact.recommendation.netRealizationPaise,
    firstFailure(arithmeticFailures) ??
      "Economics summary net realization must equal the recommendation.",
  );

  let provenanceFailure: string | undefined;
  try {
    provenanceFailure = verifyProvenance(artifact);
  } catch (error) {
    provenanceFailure = `Provenance verification failed: ${String(error)}`;
  }
  collector.add(
    "provenance_references",
    provenanceFailure === undefined,
    provenanceFailure,
  );

  let snapshotMetadata: import("../market/snapshot-schema.ts").SnapshotMetadata;
  try {
    snapshotMetadata = economicsContext().repository.getSnapshotMetadata();
  } catch (error) {
    collector.add(
      "snapshot_provenance",
      false,
      `Snapshot metadata cannot be read: ${String(error)}`,
    );
    snapshotMetadata = undefined as never;
  }

  if (snapshotMetadata !== undefined) {
    const snapshot = artifact.provenance.snapshot;
    const metadataComparisons: Array<[string, unknown, unknown]> = [
      ["schemaVersion", snapshot.schemaVersion, snapshotMetadata.schemaVersion],
      ["capturedAt", snapshot.capturedAt, snapshotMetadata.capturedAt],
      [
        "sourceUpdatedAt",
        snapshot.sourceUpdatedAt,
        snapshotMetadata.sourceUpdatedAt,
      ],
      ["sha256", snapshot.sha256, snapshotMetadata.sha256],
      ["rowCount", snapshot.rowCount, snapshotMetadata.rowCount],
      ["marketCount", snapshot.marketCount, snapshotMetadata.marketCount],
      [
        "commodityCount",
        snapshot.commodityCount,
        snapshotMetadata.commodityCount,
      ],
    ];
    const metadataMismatch = metadataComparisons.find(
      ([, actual, expected]) => actual !== expected,
    );
    collector.add(
      "snapshot_provenance",
      metadataMismatch === undefined,
      metadataMismatch === undefined
        ? undefined
        : `Snapshot provenance ${metadataMismatch[0]} does not match the validated snapshot metadata.`,
    );
  }

  let evidenceVerification:
    | ReturnType<typeof verifyDecisionEvidence>
    | undefined;
  let evidenceFailure: string | undefined;
  try {
    evidenceVerification = verifyDecisionEvidence(
      buildComparisonPayload(artifact),
    );
    if (!evidenceVerification.passed) {
      evidenceFailure = `Existing evidence verifier failed: ${evidenceVerification.failedCheckIds.join(", ")}.`;
    }
  } catch (error) {
    evidenceFailure = `Existing evidence verifier threw: ${String(error)}`;
  }
  collector.add(
    "evidence_verification",
    evidenceFailure === undefined,
    evidenceFailure,
  );

  collector.add(
    "evidence_verification_consistent",
    evidenceVerification !== undefined &&
      sameJson(artifact.verification, evidenceVerification),
    "Stored verification result does not match a fresh deterministic verification.",
  );

  const expectedAvailability = expectedScenarioAvailability();
  collector.add(
    "scenario_availability",
    sameJson(artifact.scenarioAvailability, expectedAvailability),
    "Scenario availability metadata does not match the scenario engine.",
  );

  return collector.finish();
}
