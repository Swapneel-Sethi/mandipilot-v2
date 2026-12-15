import { economicsContext, withEconomicsContext } from "../../../lib/economics/context.ts";
import { z } from "zod";
import { resolveOriginLocation } from "../../../lib/geo/origin.ts";
import {
  ArtifactVerificationResultSchema,
  DecisionArtifactSchema,
  type DecisionArtifact,
  createDecisionArtifact,
  verifyDecisionArtifact,
} from "../../../lib/decision/artifact.ts";
import {
  COMPARISON_OBJECTIVE,
  COMPARISON_TIE_BREAKER_POLICY,
  ComparisonRequestSchema,
  type ComparisonRequest,
  type ComparisonResult,
  RecommendationSchema,
  EvidenceGradeSchema,
  DecisionVerificationResultSchema,
  ComparisonCandidateSchema,
  ComparisonProvenanceSchema,
  compareRouteDestinations,
  verifyDecisionEvidence,
} from "../../../lib/economics/compare.ts";
import {
  RouteEconomicsError,
  ROUTE_ENGINE_VERSION,
  ROUTE_ROUNDING,
} from "../../../lib/economics/route.ts";
import {
  MarketRepositoryError,
} from "../../../lib/market/repository.ts";
import { ensureRuntimeRepository } from "../../../lib/market/runtime-repository.ts";

export const COMPARE_API_ERROR_CODES = [
  "INVALID_JSON",
  "INVALID_REQUEST",
  "INVALID_DESTINATION_SET",
  "UNKNOWN_MARKET",
  "UNKNOWN_COMMODITY",
  "ORIGIN_UNAVAILABLE",
  "NO_PRICE_OBSERVATION",
  "UNRESOLVED_MARKET",
  "PRICE_SELECTION_AMBIGUOUS",
  "UNSUPPORTED_PRICE_EVIDENCE",
  "UNSUPPORTED_SHRINKAGE",
  "SNAPSHOT_INVALID",
  "EVIDENCE_VERIFICATION_FAILED",
  "ARTIFACT_VERIFICATION_FAILED",
  "INTERNAL_ERROR",
] as const;

export type CompareApiErrorCode =
  (typeof COMPARE_API_ERROR_CODES)[number];

const destinationIdsSchema = z
  .array(z.string().min(1).max(200))
  .min(2)
  .max(4)
  .refine((ids) => new Set(ids).size === ids.length, {
    error: "Destination market ids must be unique",
  });

export const CompareApiRequestSchema = z
  .strictObject({
    originMarketId: z.string().min(1).max(200).optional(),
    /**
     * A seller's origin is a geographic location. A place name resolves to
     * validated coordinates independently of any price observation, so a town
     * that is not itself a priced market can still be compared from.
     */
    originLocation: z.string().min(1).max(200).optional(),
    commodityId: z.string().min(1).max(200),
  quantityKg: z.int().positive().max(100_000_000),
  quantityUnit: z.literal("kg"),
  destinationMarketIds: destinationIdsSchema,
  storageDays: z.int().nonnegative().max(3_650).optional(),
  applyStorageShrinkage: z.boolean().optional(),
  priceSelection: z
    .strictObject({
      field: z.enum(["modal", "min", "max"]).default("modal"),
      date: z.iso.date().optional(),
      grade: z.string().min(1).max(200).optional(),
    })
    .optional(),
  })
  .refine(
    (body) =>
      (body.originMarketId === undefined) !==
      (body.originLocation === undefined),
    {
      error:
        "Provide exactly one origin: originMarketId or originLocation",
      path: ["originLocation"],
    },
  );

export type CompareApiRequest = z.infer<typeof CompareApiRequestSchema>;

export const DataClassificationSchema = z.strictObject({
  path: z.string().min(1),
  kind: z.enum(["observed", "derived"]),
  authority: z.string().min(1),
});

export const CompareResponseSchema = z.strictObject({
  objective: z.literal(COMPARISON_OBJECTIVE),
  tieBreakerPolicy: z.tuple([
    z.literal("higher_net_realization_paise"),
    z.literal("higher_net_paise_per_kg"),
    z.literal("lower_seller_borne_cost_paise"),
    z.literal("shorter_distance_metres"),
    z.literal("ascending_destination_market_id"),
  ]),
  request: ComparisonRequestSchema,
  dataClassification: z.array(DataClassificationSchema).min(1),
  rankedCandidates: z.array(ComparisonCandidateSchema).min(2).max(4),
  recommendation: RecommendationSchema,
  evidence: EvidenceGradeSchema,
  verification: DecisionVerificationResultSchema,
  artifactVerification: ArtifactVerificationResultSchema,
  decisionArtifact: DecisionArtifactSchema,
  decisionId: z.string().min(1),
  provenance: ComparisonProvenanceSchema,
  createdAt: z.iso.datetime({ offset: true }),
});

export type CompareResponse = z.infer<typeof CompareResponseSchema>;

const ApiErrorSchema = z.strictObject({
  error: z.strictObject({
    code: z.string().min(1),
    message: z.string().min(1),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});

function errorResponse(
  code: CompareApiErrorCode,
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

const DATA_CLASSIFICATION: Array<z.infer<typeof DataClassificationSchema>> = [
  {
    path: "rankedCandidates[].route.price",
    kind: "observed",
    authority: "Validated market snapshot observation (observationId, date, grade, paisePerQtl, sourceId)",
  },
  {
    path: "rankedCandidates[].route.markets",
    kind: "observed",
    authority: "Validated market snapshot identity and cached OpenStreetMap coordinate registry",
  },
  {
    path: "rankedCandidates[].route.costLines",
    kind: "derived",
    authority: `Route engine ${ROUTE_ENGINE_VERSION} applying the sourced assumption registry with ${ROUTE_ROUNDING} rounding`,
  },
  {
    path: "rankedCandidates[].route.netRealizationPaise",
    kind: "derived",
    authority: `Route engine ${ROUTE_ENGINE_VERSION}; buyer-borne costs are never deducted from seller net`,
  },
  {
    path: "rankedCandidates[].route.distance",
    kind: "derived",
    authority: "Haversine great-circle estimate over validated coordinates; no sourced road-distance factor",
  },
  {
    path: "recommendation",
    kind: "derived",
    authority: `Comparison engine ranking under ${COMPARISON_OBJECTIVE}`,
  },
  {
    path: "decisionArtifact.decisionId",
    kind: "derived",
    authority: "Canonical SHA-256 decision identity; excludes creation metadata",
  },
];

function toComparisonRequest(body: CompareApiRequest): ComparisonRequest {
  const shared = {
    commodityId: body.commodityId,
    quantityKg: body.quantityKg,
    destinationMarketIds: body.destinationMarketIds,
    ...(body.storageDays === undefined ? {} : { storageDays: body.storageDays }),
    ...(body.applyStorageShrinkage === undefined
      ? {}
      : { applyStorageShrinkage: body.applyStorageShrinkage }),
    ...(body.priceSelection === undefined ? {} : { priceSelection: body.priceSelection }),
  };

  if (body.originLocation !== undefined) {
    const resolution = resolveOriginLocation(body.originLocation);
    if (resolution.status !== "resolved") {
      throw new RouteEconomicsError(
        "ORIGIN_UNAVAILABLE",
        resolution.message,
        {
          originLocation: body.originLocation,
          suggestions: resolution.suggestions,
        },
      );
    }
    return ComparisonRequestSchema.parse({
      ...shared,
      origin: resolution.origin,
    });
  }

  return ComparisonRequestSchema.parse({
    ...shared,
    originMarketId: body.originMarketId,
  });
}

function assertReferencesExist(request: ComparisonRequest): void {
  try {
    // A geographic origin carries its own validated coordinates and is not a
    // snapshot market, so it is not looked up here.
    if (request.origin === undefined) {
      economicsContext().repository.getMarketById(request.originMarketId ?? "");
    }
    economicsContext().repository.getCommodityById(request.commodityId);
    for (const destinationMarketId of request.destinationMarketIds) {
      economicsContext().repository.getMarketById(destinationMarketId);
    }
  } catch (error) {
    if (error instanceof MarketRepositoryError) {
      throw new RouteEconomicsError(
        error.code === "COMMODITY_NOT_FOUND"
          ? "UNKNOWN_COMMODITY"
          : "UNKNOWN_MARKET",
        error.message,
        error.details,
      );
    }
    throw error;
  }
}

async function readJsonBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.trim().length === 0) {
    throw new CompareApiBodyError(
      "INVALID_JSON",
      "Request body must be a JSON object",
      { reason: "empty_body" },
    );
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new CompareApiBodyError(
      "INVALID_JSON",
      "Request body is not valid JSON",
      { reason: String(error) },
    );
  }
}

class CompareApiBodyError extends Error {
  readonly code: CompareApiErrorCode;
  readonly details: Record<string, unknown>;

  constructor(
    code: CompareApiErrorCode,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "CompareApiBodyError";
    this.code = code;
    this.details = details;
  }
}

function mapRouteError(error: RouteEconomicsError): {
  code: CompareApiErrorCode;
  status: number;
  message: string;
} {
  switch (error.code) {
    case "ORIGIN_UNAVAILABLE":
      return {
        code: "ORIGIN_UNAVAILABLE",
        status: 422,
        message: error.message,
      };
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
    case "UNRESOLVED_MARKET":
      return {
        code: "UNRESOLVED_MARKET",
        status: 400,
        message: "A referenced market has no validated coordinate record",
      };
    case "PRICE_SELECTION_AMBIGUOUS":
      return {
        code: "PRICE_SELECTION_AMBIGUOUS",
        status: 400,
        message: "Price selection is ambiguous; select a grade explicitly",
      };
    case "UNSUPPORTED_PRICE_EVIDENCE":
      return {
        code: "UNSUPPORTED_PRICE_EVIDENCE",
        status: 400,
        message: "The requested price selection is not supported by the snapshot",
      };
    case "SHRINKAGE_UNSUPPORTED":
    case "SHRINKAGE_REQUIRES_STORAGE_DAYS":
      return {
        code: "UNSUPPORTED_SHRINKAGE",
        status: 400,
        message: "The requested storage or shrinkage combination is unsupported",
      };
    default:
      return {
        code: "INTERNAL_ERROR",
        status: 500,
        message: "Unexpected internal failure while computing route economics",
      };
  }
}

export async function POST(request: Request): Promise<Response> {
  const repository = await ensureRuntimeRepository();
  return withEconomicsContext(repository, () => comparePost(request));
}

async function comparePost(request: Request): Promise<Response> {
  try {

    const body = await readJsonBody(request);

    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      throw new CompareApiBodyError(
        "INVALID_REQUEST",
        "Request body must be a JSON object",
        { receivedType: Array.isArray(body) ? "array" : typeof body },
      );
    }

    const parsedRequest = CompareApiRequestSchema.safeParse(body);
    if (!parsedRequest.success) {
      throw new CompareApiBodyError(
        "INVALID_REQUEST",
        "Request body failed schema validation",
        { issues: zodIssues(parsedRequest.error) },
      );
    }

    const comparisonRequest = toComparisonRequest(parsedRequest.data);

    let comparison: ComparisonResult;
    try {
      assertReferencesExist(comparisonRequest);
      comparison = await compareRouteDestinations(comparisonRequest);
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

    // Deterministic verification is re-run on the returned payload so the
    // caller receives the same evidence result the engine enforced.
    const verification = verifyDecisionEvidence(comparison);
    if (!verification.passed) {
      return errorResponse(
        "EVIDENCE_VERIFICATION_FAILED",
        "Deterministic evidence verification failed; no recommendation is returned",
        422,
        { failedCheckIds: verification.failedCheckIds },
      );
    }

    // Creation metadata is display-only and is derived from the validated
    // snapshot capture time so identical logical inputs stay byte-identical.
    const createdAt = economicsContext().repository.getSnapshotMetadata().capturedAt;

    let artifact: DecisionArtifact;
    try {
      artifact = createDecisionArtifact({
        comparison,
        createdAt,
      });
    } catch (error) {
      return errorResponse(
        "ARTIFACT_VERIFICATION_FAILED",
        "The deterministic Decision Artifact could not be created or verified",
        422,
        {
          reason: error instanceof Error ? error.message : String(error),
          ...(error instanceof Error &&
          "details" in error &&
          typeof (error as { details?: unknown }).details === "object"
            ? {
                details: (error as { details: Record<string, unknown> })
                  .details,
              }
            : {}),
        },
      );
    }

    const artifactVerification = verifyDecisionArtifact(artifact);
    if (!artifactVerification.passed) {
      return errorResponse(
        "ARTIFACT_VERIFICATION_FAILED",
        "Artifact verification failed; no recommendation is returned",
        422,
        { failedCheckIds: artifactVerification.failedCheckIds },
      );
    }

    const response: CompareResponse = CompareResponseSchema.parse({
      objective: COMPARISON_OBJECTIVE,
      tieBreakerPolicy: [...COMPARISON_TIE_BREAKER_POLICY],
      request: comparison.request,
      dataClassification: DATA_CLASSIFICATION,
      rankedCandidates: comparison.candidates,
      recommendation: comparison.recommendation,
      evidence: comparison.evidence,
      verification,
      artifactVerification,
      decisionArtifact: artifact,
      decisionId: artifact.decisionId,
      provenance: comparison.provenance,
      createdAt: artifact.metadata.createdAt,
    });

    return Response.json(response, {
      status: 200,
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    if (error instanceof CompareApiBodyError) {
      const status =
        error.code === "INVALID_JSON" || error.code === "INVALID_REQUEST"
          ? 400
          : 400;
      return errorResponse(error.code, error.message, status, error.details);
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