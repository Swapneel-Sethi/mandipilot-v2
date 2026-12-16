import { economicsContext, withEconomicsContext } from "../../../lib/economics/context.ts";
import { ADMINISTRATIVE_PRECISION_GENERATION } from "../../../lib/geo/market-locations.ts";
import { resolveOriginLocation } from "../../../lib/geo/origin.ts";
import { repositoryForArtifact } from "../../../lib/market/artifact-repository.ts";
import { z } from "zod";
import {
  DecisionArtifactSchema,
  type DecisionArtifact,
  verifyDecisionArtifact,
} from "../../../lib/decision/artifact.ts";
import {
  SCENARIO_ROUNDING,
  ScenarioOverridesSchema,
  ScenarioResultSchema,
  type ScenarioResult,
  calculateScenario,
} from "../../../lib/economics/scenario.ts";
import {
  RouteEconomicsError,
  ROUTE_ENGINE_VERSION,
  RouteResultSchema,
  type RouteResult,
} from "../../../lib/economics/route.ts";
import {
  COMPARISON_OBJECTIVE,
  COMPARISON_TIE_BREAKER_POLICY,
  COMPARE_ENGINE_VERSION,
  type DecisionVerificationResult,
  ComparisonRequestSchema,
  verifyDecisionEvidence,
} from "../../../lib/economics/compare.ts";
import {
  MarketRepositoryError,
} from "../../../lib/market/repository.ts";
import { ensureRuntimeRepository } from "../../../lib/market/runtime-repository.ts";

export const SCENARIO_API_ERROR_CODES = [
  "INVALID_JSON",
  "INVALID_REQUEST",
  "INVALID_BASELINE",
  "BASELINE_VERIFICATION_FAILED",
  "UNKNOWN_MARKET",
  "UNKNOWN_COMMODITY",
  "NO_PRICE_OBSERVATION",
  "PRICE_SELECTION_AMBIGUOUS",
  "UNSUPPORTED_SHRINKAGE",
  "SCENARIO_VERIFICATION_FAILED",
  "SNAPSHOT_INVALID",
  "INTERNAL_ERROR",
] as const;

export type ScenarioApiErrorCode =
  (typeof SCENARIO_API_ERROR_CODES)[number];

export const ScenarioApiRequestSchema = z.strictObject({
  baseline: DecisionArtifactSchema,
  overrides: ScenarioOverridesSchema.default({}),
  targetNetRealizationPaise: z
    .int()
    .nonnegative()
    .max(Number.MAX_SAFE_INTEGER)
    .optional(),
});

export type ScenarioApiRequest = z.infer<
  typeof ScenarioApiRequestSchema
>;

export const ScenarioWarningSchema = z.strictObject({
  code: z.enum([
    "zero_storage_sentinel",
    "estimated_storage",
    "buyer_borne_excluded",
    "distance_estimated",
  ]),
  message: z.string().min(1),
});

/**
 * Authoritative list of every scenario verification check. The schema enum,
 * the collector, and the reported totals are all derived from this one array,
 * so the check count can never drift from the declared identifiers.
 */
export const SCENARIO_VERIFICATION_CHECK_IDS = [
  "baseline_artifact_schema",
  "baseline_artifact_verified",
  "referenced_markets",
  "referenced_commodity",
  "referenced_price_evidence",
  "baseline_economics",
  "baseline_recommendation",
  "scenario_schema",
  "delta_conservation",
  "break_even_units",
  "rounding_policy",
  "buyer_borne_exclusion",
] as const;

export type ScenarioVerificationCheckId =
  (typeof SCENARIO_VERIFICATION_CHECK_IDS)[number];

/** Baseline evidence checks that carry the economics invariant requirements. */
const BASELINE_ECONOMICS_CHECK_IDS = [
  "route_arithmetic",
  "buyer_borne_exclusion",
] as const;

/** Baseline evidence checks that carry the ranking and recommendation requirements. */
const BASELINE_RECOMMENDATION_CHECK_IDS = [
  "recommendation_exists",
  "recommendation_rank",
  "ranking_policy",
  "recommendation_rationale",
  "recommendation_evidence",
] as const;

export const ScenarioVerificationCheckSchema = z.strictObject({
  id: z.enum(SCENARIO_VERIFICATION_CHECK_IDS),
  passed: z.boolean(),
  failureReason: z.string().min(1).optional(),
});

export const ScenarioVerificationResultSchema = z.strictObject({
  passed: z.boolean(),
  checks: z.array(ScenarioVerificationCheckSchema).min(1),
  failedCheckIds: z.array(z.string()),
});

export const ScenarioResponseSchema = ScenarioResultSchema.extend({
  baseline: z.strictObject({
    decisionId: z.string().min(1),
    destinationMarketId: z.string().min(1),
    route: RouteResultSchema,
  }),
  inputs: z.strictObject({
    baseline: z.intersection(
      ScenarioResultSchema.shape.inputs.shape.baseline,
      z.strictObject({
        decisionId: z.string().min(1),
        quantityUnit: z.literal("kg"),
      }),
    ),
    overrides: ScenarioResultSchema.shape.inputs.shape.overrides,
    targetNetRealizationPaise: z.int(),
  }),
  verification: ScenarioVerificationResultSchema,
  baselineVerification: z.strictObject({
    passed: z.boolean(),
    failedCheckIds: z.array(z.string()),
  }),
  warnings: z.strictObject({
    baseline: z.array(z.string().min(1)),
    scenario: z.array(z.string().min(1)),
    structured: z.array(ScenarioWarningSchema),
  }),
});

export type ScenarioResponse = z.infer<typeof ScenarioResponseSchema>;

const ApiErrorSchema = z.strictObject({
  error: z.strictObject({
    code: z.string().min(1),
    message: z.string().min(1),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});

class ScenarioApiBodyError extends Error {
  readonly code: ScenarioApiErrorCode;
  readonly details: Record<string, unknown>;

  constructor(
    code: ScenarioApiErrorCode,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "ScenarioApiBodyError";
    this.code = code;
    this.details = details;
  }
}

function errorResponse(
  code: ScenarioApiErrorCode,
  message: string,
  status: number,
  details?: Record<string, unknown>,
): Response {
  return Response.json(
    ApiErrorSchema.parse({
      error: {
        code,
        message,
        ...(details === undefined ? {} : { details }),
      },
    }),
    { status, headers: { "cache-control": "no-store" } },
  );
}

function zodIssues(error: z.ZodError) {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join("."),
    code: issue.code,
    message: issue.message,
  }));
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

type ScenarioCheckCollector = {
  add: (
    id: z.infer<typeof ScenarioVerificationCheckSchema>["id"],
    passed: boolean,
    reason?: string,
  ) => void;
  finish: () => z.infer<typeof ScenarioVerificationResultSchema>;
};

export function createScenarioCheckCollector(): ScenarioCheckCollector {
  const checks: Array<z.infer<typeof ScenarioVerificationCheckSchema>> = [];

  return {
    add: (id, passed, reason) => {
      if (checks.some((check) => check.id === id)) {
        throw new Error(
          `Scenario verification check collected twice: ${id}`,
        );
      }
      checks.push({
        id,
        passed,
        ...(passed ? {} : { failureReason: reason ?? `Failed check: ${id}` }),
      });
    },
    finish: () => {
      const collectedIds = new Set(checks.map((check) => check.id));
      const missing = SCENARIO_VERIFICATION_CHECK_IDS.filter(
        (id) => !collectedIds.has(id),
      );
      if (missing.length > 0) {
        throw new Error(
          `Scenario verification is missing checks: ${missing.join(", ")}`,
        );
      }

      const failedCheckIds = checks
        .filter((check) => !check.passed)
        .map((check) => check.id);

      // `passed`, `checks`, and `failedCheckIds` are all derived from this one
      // collection, so the reported totals can never disagree with the IDs.
      return ScenarioVerificationResultSchema.parse({
        passed: failedCheckIds.length === 0,
        checks,
        failedCheckIds,
      });
    },
  };
}

function mapRouteError(error: RouteEconomicsError): {
  code: ScenarioApiErrorCode;
  status: number;
  message: string;
} {
  switch (error.code) {
    case "UNKNOWN_MARKET":
      return {
        code: "UNKNOWN_MARKET",
        status: 404,
        message: "A referenced market does not exist in the validated snapshot",
      };
    case "UNKNOWN_COMMODITY":
      return {
        code: "UNKNOWN_COMMODITY",
        status: 404,
        message: "A referenced commodity does not exist in the validated snapshot",
      };
    case "NO_PRICE_OBSERVATION":
      return {
        code: "NO_PRICE_OBSERVATION",
        status: 404,
        message: "A referenced price observation does not exist in the validated snapshot",
      };
    case "PRICE_SELECTION_AMBIGUOUS":
      return {
        code: "PRICE_SELECTION_AMBIGUOUS",
        status: 400,
        message: "Price selection is ambiguous; select a grade explicitly",
      };
    case "SHRINKAGE_UNSUPPORTED":
    case "SHRINKAGE_REQUIRES_STORAGE_DAYS":
      return {
        code: "UNSUPPORTED_SHRINKAGE",
        status: 400,
        message: "The requested storage or shrinkage combination is unsupported",
      };
    case "UNRESOLVED_MARKET":
      return {
        code: "UNKNOWN_MARKET",
        status: 404,
        message: "A referenced market has no validated coordinate record",
      };
    default:
      return {
        code: "INTERNAL_ERROR",
        status: 500,
        message: "Unexpected internal failure while computing route economics",
      };
  }
}

function scenarioBaselineFromArtifact(artifact: DecisionArtifact) {
  const recommended = artifact.rankedCandidates.find(
    (candidate) =>
      candidate.route.destination.id ===
      artifact.recommendation.destinationMarketId,
  );
  if (recommended === undefined) {
    throw new ScenarioApiBodyError(
      "INVALID_BASELINE",
      "Baseline artifact recommendation is absent from ranked candidates",
      {
        destinationMarketId: artifact.recommendation.destinationMarketId,
      },
    );
  }

  const request = ComparisonRequestSchema.parse(artifact.request);

  return {
    ...(request.origin === undefined
      ? { originMarketId: request.originMarketId }
      : { origin: request.origin }),
    destinationMarketId: recommended.route.destination.id,
    commodityId: request.commodityId,
    quantityKg: request.quantityKg,
    ...(request.storageDays === undefined ? {} : { storageDays: request.storageDays }),
    ...(request.applyStorageShrinkage === undefined
      ? {}
      : { applyStorageShrinkage: request.applyStorageShrinkage }),
    ...(request.priceSelection === undefined
      ? {}
      : { priceSelection: request.priceSelection }),
  };
}

function verifyScenarioResult(
  artifact: DecisionArtifact,
  baselineRoute: RouteResult,
  result: ScenarioResult,
  baselineEvidence: DecisionVerificationResult,
): z.infer<typeof ScenarioVerificationResultSchema> {
  const collector = createScenarioCheckCollector();

  collector.add(
    "baseline_artifact_schema",
    DecisionArtifactSchema.safeParse(artifact).success,
    "Baseline artifact failed schema validation",
  );

  const parsedScenario = ScenarioResultSchema.safeParse(result);
  collector.add(
    "scenario_schema",
    parsedScenario.success,
    parsedScenario.success
      ? undefined
      : "Scenario result failed schema validation",
  );

  if (!parsedScenario.success) {
    return collector.finish();
  }

  const scenario = parsedScenario.data.scenario;

  collector.add(
    "baseline_artifact_verified",
    sameJson(parsedScenario.data.baseline, baselineRoute),
    "Scenario baseline must equal the verified baseline route unchanged",
  );

  // Baseline economics and recommendation are asserted from the baseline
  // evidence verification already run against the artifact, so no economics
  // or ranking logic is reimplemented here.
  const failedBaselineCheckIds = new Set(
    baselineEvidence.failedCheckIds,
  );
  const failedEconomics = BASELINE_ECONOMICS_CHECK_IDS.filter((id) =>
    failedBaselineCheckIds.has(id),
  );
  collector.add(
    "baseline_economics",
    failedEconomics.length === 0,
    `Baseline economics checks failed: ${failedEconomics.join(", ")}`,
  );

  const failedRecommendation = BASELINE_RECOMMENDATION_CHECK_IDS.filter(
    (id) => failedBaselineCheckIds.has(id),
  );
  collector.add(
    "baseline_recommendation",
    failedRecommendation.length === 0,
    `Baseline recommendation checks failed: ${failedRecommendation.join(", ")}`,
  );

  // Absolute paise values must conserve exactly. Per-unit deltas are rounded
    // at the delta by the scenario engine, so they may differ from the
    // difference of the two rounded rates by at most one unit.
    collector.add(
      "delta_conservation",
      parsedScenario.data.deltas.grossSaleValuePaise ===
        scenario.grossSaleValuePaise - baselineRoute.grossSaleValuePaise &&
        parsedScenario.data.deltas.totalSellerBorneCostPaise ===
          scenario.totalSellerBorneCostPaise -
          baselineRoute.totalSellerBorneCostPaise &&
        parsedScenario.data.deltas.netRealizationPaise ===
          scenario.netRealizationPaise - baselineRoute.netRealizationPaise &&
        Math.abs(
          parsedScenario.data.deltas.netPerKgPaise -
            (scenario.netPerKg.roundedPaise -
              baselineRoute.netPerKg.roundedPaise),
        ) <= 1 &&
        Math.abs(
          parsedScenario.data.deltas.netPerQuintalPaise -
            (scenario.netPerQuintal.roundedPaise -
              baselineRoute.netPerQuintal.roundedPaise),
        ) <= 1 &&
        Math.abs(
          parsedScenario.data.deltas.netPerTonnePaise -
            (scenario.netPerTonne.roundedPaise -
              baselineRoute.netPerTonne.roundedPaise),
        ) <= 1,
      "Scenario deltas must conserve scenario minus baseline paise and per-unit rates",
    );

  const priceBreakEven = parsedScenario.data.breakEven.destinationPrice;
  collector.add(
    "break_even_units",
    priceBreakEven.unit === "paise_per_quintal" &&
      parsedScenario.data.breakEven.freightRate.unit ===
        "paise_per_tonne_km" &&
      priceBreakEven.status !== "computed" ||
      (priceBreakEven.status === "computed" &&
        priceBreakEven.perKg.unit === "paise_per_kg" &&
        priceBreakEven.perTonne.unit === "paise_per_tonne"),
    "Break-even outputs must retain explicit paise units",
  );

  collector.add(
    "rounding_policy",
    parsedScenario.data.deltas.rounding === SCENARIO_ROUNDING,
    "Scenario deltas must use the scenario rounding policy",
  );

  const buyerFailures = scenario.costLines.filter(
    (line) =>
      line.payer === "buyer_trader" && line.deductedFromSellerNet,
  );
  collector.add(
    "buyer_borne_exclusion",
    buyerFailures.length === 0,
    "Buyer-borne costs must never be deducted from seller net realization",
  );

  let marketFailure: string | undefined;
  let commodityFailure: string | undefined;
  let priceFailure: string | undefined;
  try {
    // A geographic origin has no market identity, so only a market origin is
    // looked up in the snapshot here.
    if (!("originKind" in scenario.origin)) {
      economicsContext().repository.getMarketById(scenario.origin.id);
    }
    economicsContext().repository.getMarketById(scenario.destination.id);
  } catch (error) {
    marketFailure = `Market reference could not be resolved: ${String(error)}`;
  }
  try {
    economicsContext().repository.getCommodityById(scenario.commodity.id);
  } catch (error) {
    commodityFailure = `Commodity reference could not be resolved: ${String(error)}`;
  }
  try {
    const observations = economicsContext().repository.getPriceObservations({
      marketId: scenario.destination.id,
      commodityId: scenario.commodity.id,
      date: scenario.price.date,
      grade: scenario.price.grade,
    });
    const observed = observations.find(
      (item) => item.id === scenario.price.observationId,
    );
    if (observed === undefined) {
      priceFailure = `Observation ${scenario.price.observationId} is not in the validated snapshot.`;
    } else if (observed.modalPaisePerQtl < scenario.price.paisePerQtl) {
      priceFailure = "Scenario price override must not fabricate observation evidence.";
    }
  } catch (error) {
    priceFailure = `Observation ${scenario.price.observationId} could not be resolved: ${String(error)}`;
  }
  collector.add("referenced_markets", marketFailure === undefined, marketFailure);
  collector.add(
    "referenced_commodity",
    commodityFailure === undefined,
    commodityFailure,
  );
  collector.add(
    "referenced_price_evidence",
    priceFailure === undefined,
    priceFailure,
  );

  return collector.finish();
}

function structuredWarnings(
  result: ScenarioResult,
): Array<z.infer<typeof ScenarioWarningSchema>> {
  const warnings: Array<z.infer<typeof ScenarioWarningSchema>> = [];

  if (
    result.assumptions.storage !== null &&
    result.assumptions.storage.registryValue === 0 &&
    result.assumptions.storage.storageDays > 0
  ) {
    warnings.push({
      code: "zero_storage_sentinel",
      message:
        "Storage cost used the registry's zero sentinel; no storage charge was applied.",
    });
  }

  if (result.assumptions.storage?.assumptionId === "storage-mswc-bajari-proxy") {
    warnings.push({
      code: "estimated_storage",
      message: "Storage uses an older MSWC Bajari dry-warehouse benchmark as an estimate, not a current local or cold-storage quote.",
    });
  }

  warnings.push({
    code: "buyer_borne_excluded",
    message:
      "Buyer-borne market fees and supervision are excluded from seller net realization.",
  });

  if (result.baseline.distance.method === "great_circle_fallback") {
    warnings.push({
      code: "distance_estimated",
      message:
        "Distance is an estimated great-circle Haversine value; no sourced road-distance factor is applied.",
    });
  }

  return warnings;
}

async function readJsonBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.trim().length === 0) {
    throw new ScenarioApiBodyError(
      "INVALID_JSON",
      "Request body must be a JSON object",
      { reason: "empty_body" },
    );
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new ScenarioApiBodyError(
      "INVALID_JSON",
      "Request body is not valid JSON",
      { reason: String(error) },
    );
  }
}

export async function POST(request: Request): Promise<Response> {
  const active = await ensureRuntimeRepository();
  let repository = active;
  try {
    const body: unknown = await request.clone().json();
    const parsed = ScenarioApiRequestSchema.safeParse(body);
    if (parsed.success) {
      const resolved = await repositoryForArtifact(parsed.data.baseline, active);
      if (resolved === null) {
        return errorResponse("BASELINE_VERIFICATION_FAILED", "The snapshot needed to verify this decision is unavailable", 422, { failedCheckIds: ["snapshot_unavailable"] });
      }
      repository = resolved;
    }
  } catch { /* The normal request parser returns the structured error. */ }
  return withEconomicsContext(repository, () => scenarioPost(request));
}

async function scenarioPost(request: Request): Promise<Response> {
  try {

    const body = await readJsonBody(request);

    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      throw new ScenarioApiBodyError(
        "INVALID_REQUEST",
        "Request body must be a JSON object",
        { receivedType: Array.isArray(body) ? "array" : typeof body },
      );
    }

    const parsed = ScenarioApiRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new ScenarioApiBodyError(
        "INVALID_REQUEST",
        "Request body failed schema validation",
        { issues: zodIssues(parsed.error) },
      );
    }

    const { baseline, overrides, targetNetRealizationPaise } = parsed.data;

    // 1. The baseline artifact is never repaired; it is verified as submitted.
    const baselineVerification = verifyDecisionArtifact(baseline);
    if (!baselineVerification.passed) {
      return errorResponse(
        "BASELINE_VERIFICATION_FAILED",
        "Baseline Decision Artifact failed deterministic verification",
        422,
        { failedCheckIds: baselineVerification.failedCheckIds },
      );
    }

    // 2. Referenced market, commodity, and price evidence must resolve.
    const recommendedRoute = baseline.rankedCandidates.find(
      (candidate) =>
        candidate.route.destination.id ===
        baseline.recommendation.destinationMarketId,
    );
    if (recommendedRoute === undefined) {
      return errorResponse(
        "BASELINE_VERIFICATION_FAILED",
        "Baseline recommendation is absent from ranked candidates",
        422,
        {
          destinationMarketId: baseline.recommendation.destinationMarketId,
        },
      );
    }

    try {
      if (!("originKind" in recommendedRoute.route.origin)) {
        economicsContext().repository.getMarketById(recommendedRoute.route.origin.id);
      }
      economicsContext().repository.getMarketById(recommendedRoute.route.destination.id);
      economicsContext().repository.getCommodityById(recommendedRoute.route.commodity.id);
      const observation = economicsContext().repository
        .getPriceObservations({
          marketId: recommendedRoute.route.destination.id,
          commodityId: recommendedRoute.route.commodity.id,
          date: recommendedRoute.route.price.date,
          grade: recommendedRoute.route.price.grade,
        })
        .find(
          (item) => item.id === recommendedRoute.route.price.observationId,
        );
      if (observation === undefined) {
        return errorResponse(
          "NO_PRICE_OBSERVATION",
          "Baseline price observation is absent from the validated snapshot",
          404,
          {
            observationId: recommendedRoute.route.price.observationId,
          },
        );
      }
    } catch (error) {
      if (error instanceof MarketRepositoryError) {
        const mapped = mapRouteError(
          new RouteEconomicsError(
            error.code === "COMMODITY_NOT_FOUND"
              ? "UNKNOWN_COMMODITY"
              : error.code === "PRICE_SELECTION_AMBIGUOUS"
                ? "PRICE_SELECTION_AMBIGUOUS"
                : "UNKNOWN_MARKET",
            error.message,
            error.details,
          ),
        );
        return errorResponse(
          mapped.code,
          mapped.message,
          mapped.status,
          error.details,
        );
      }
      throw error;
    }

    // 3. Baseline economics and recommendation are re-verified independently.
    const baselineEvidence = verifyDecisionEvidence({
      engineVersion: COMPARE_ENGINE_VERSION,
      objective: COMPARISON_OBJECTIVE,
      tieBreakerPolicy: [...COMPARISON_TIE_BREAKER_POLICY],
      request: baseline.request,
      candidates: baseline.rankedCandidates,
      recommendedDestinationMarketId: baseline.recommendation.destinationMarketId,
      recommendation: baseline.recommendation,
      evidence: baseline.evidence,
      provenance: baseline.provenance,
    });
    if (!baselineEvidence.passed) {
      return errorResponse(
        "BASELINE_VERIFICATION_FAILED",
        "Baseline economics or recommendation failed deterministic verification",
        422,
        { failedCheckIds: baselineEvidence.failedCheckIds },
      );
    }

    const baselineRoute = recommendedRoute.route;
    if (baselineRoute.engineVersion !== ROUTE_ENGINE_VERSION) {
      return errorResponse("INVALID_BASELINE", "This historical decision uses an earlier cost model. Run a new comparison to use the current scenario calculator; the historical decision remains unchanged.", 409);
    }
    const scenarioBaseline = scenarioBaselineFromArtifact(baseline);
    // A corrected coordinate can materially change freight and ranking. Never
    // silently recalculate a historic baseline against a different location.
    const references = [baselineRoute.origin, baselineRoute.destination];
    const locationChanged = references.some(reference => {
      if ("originKind" in reference && reference.resolutionMethod === "market_registry") {
        const current = resolveOriginLocation(reference.canonicalQuery);
        return current.status !== "resolved" || current.origin.latitude !== reference.latitude ||
          current.origin.longitude !== reference.longitude || current.origin.sourceUrl !== reference.sourceUrl;
      }
      const marketId = "id" in reference ? reference.id : undefined;
      if (marketId === undefined) return false;
      const historical = economicsContext().locationForGeneration(marketId, baseline.provenance.marketLocations.generatedAt);
      const current = economicsContext().locationByMarketId.get(marketId);
      return historical !== undefined && current !== undefined &&
        (historical.latitude !== current.latitude || historical.longitude !== current.longitude || historical.sourceUrl !== current.sourceUrl);
    });
    if (locationChanged) {
      return errorResponse("INVALID_BASELINE", "A market coordinate has been corrected since this decision. Run a new comparison before using the current scenario calculator; the historical decision remains unchanged.", 409);
    }

    // 4. Only now is the deterministic scenario engine invoked.
    let result: ScenarioResult;
    try {
      result = await calculateScenario({
        baseline: scenarioBaseline,
        overrides,
        ...(targetNetRealizationPaise === undefined
          ? {}
          : { targetNetRealizationPaise }),
      });
    } catch (error) {
      if (error instanceof RouteEconomicsError) {
        const mapped = mapRouteError(error);
        return errorResponse(
          mapped.code,
          mapped.message,
          mapped.status,
          error.details,
        );
      }
      throw error;
    }

    // Historical artifacts used the old town-centroid label for some OSM
    // administrative boundaries. Preserve the verified baseline verbatim if
    // and only if precision labels are the sole recalculation difference.
    if (Date.parse(baseline.provenance.marketLocations.generatedAt) < Date.parse(ADMINISTRATIVE_PRECISION_GENERATION)) {
      const comparable = structuredClone(result.baseline);
      const oldRefs = [baselineRoute.origin, baselineRoute.destination];
      const newRefs = [comparable.origin, comparable.destination];
      for (let i = 0; i < oldRefs.length; i++) {
        const oldRef = oldRefs[i];
        const newRef = newRefs[i];
        if ("id" in oldRef && "id" in newRef && oldRef.coordinatePrecision === "town_centroid" && newRef.coordinatePrecision === "administrative_area_centroid") {
          newRef.coordinatePrecision = oldRef.coordinatePrecision;
        }
      }
      if (sameJson(comparable, baselineRoute)) result.baseline = baselineRoute;
    }

    const scenarioVerification = verifyScenarioResult(
      baseline,
      baselineRoute,
      result,
      baselineEvidence,
    );

    const response: ScenarioResponse = ScenarioResponseSchema.parse({
      ...result,
      baseline: {
        decisionId: baseline.decisionId,
        destinationMarketId: baseline.recommendation.destinationMarketId,
        route: result.baseline,
      },
      inputs: {
        ...result.inputs,
        baseline: {
          ...result.inputs.baseline,
          decisionId: baseline.decisionId,
          destinationMarketId: baseline.recommendation.destinationMarketId,
          quantityUnit: "kg",
        },
      },
      verification: scenarioVerification,
      baselineVerification: {
        passed: baselineVerification.passed,
        failedCheckIds: baselineVerification.failedCheckIds,
      },
      warnings: {
        baseline: result.baseline.warnings,
        scenario: result.scenario.warnings,
        structured: structuredWarnings(result),
      },
    });

    return Response.json(response, {
      status: 200,
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    if (error instanceof ScenarioApiBodyError) {
      return errorResponse(
        error.code,
        error.message,
        400,
        error.details,
      );
    }
    if (error instanceof MarketRepositoryError) {
      if (error.code === "SNAPSHOT_INVALID") {
        return errorResponse(
          "SNAPSHOT_INVALID",
          "Validated snapshot is inconsistent",
          500,
          error.details,
        );
      }
      return errorResponse(
        "INVALID_REQUEST",
        "Referenced resource could not be resolved",
        400,
        error.details,
      );
    }
    if (error instanceof RouteEconomicsError) {
      const mapped = mapRouteError(error);
      return errorResponse(
        mapped.code,
        mapped.message,
        mapped.status,
        error.details,
      );
    }
    return errorResponse(
      "INTERNAL_ERROR",
      "Unexpected internal failure",
      500,
      { message: String(error) },
    );
  }
}