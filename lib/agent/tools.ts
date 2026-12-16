import { economicsContext } from "../economics/context.ts";
import { z } from "zod";
import marketLocationsJson from "../../data/market-locations.json" with {
  type: "json",
};
import {
  MarketRepositoryError,
} from "../market/repository.ts";
import { parseMarketLocationRegistry } from "../geo/market-locations.ts";
import { LOCATION_GENERATED_AT } from "../geo/supplemental-market-locations.ts";
import { resolveOriginLocation } from "../geo/origin.ts";
import {
  COMPARISON_OBJECTIVE,
  COMPARISON_TIE_BREAKER_POLICY,
  ComparisonRequestSchema,
  ComparisonCandidateSchema,
  DecisionVerificationResultSchema,
  EvidenceGradeSchema,
  RecommendationSchema,
  ComparisonProvenanceSchema,
  compareRouteDestinations,
  verifyDecisionEvidence,
} from "../economics/compare.ts";
import {
  MAX_ROUTE_QUANTITY_KG,
  MAX_STORAGE_DAYS,
  MAX_PRICE_OVERRIDE_PAISE_PER_QTL,
  MAX_FREIGHT_OVERRIDE_PAISE_PER_TONNE_KM,
  RouteEconomicsError,
  RouteResultSchema,
  calculateRouteEconomics,
} from "../economics/route.ts";
import {
  ScenarioResultSchema,
  calculateScenario,
} from "../economics/scenario.ts";
import { assumptionRegistry } from "../economics/assumptions.ts";
import {
  ArtifactVerificationResultSchema,
  DecisionArtifactSchema,
  type DecisionArtifact,
  createDecisionArtifact,
  verifyDecisionArtifact,
} from "../decision/artifact.ts";
import { parseRupeesToIntegerPaise } from "../format-money.ts";

export const AGENT_TOOL_NAMES = [
  "search_markets",
  "calculate_route",
  "compare_routes",
  "run_scenario",
  "get_assumptions",
  "get_provenance",
] as const;

export type AgentToolName = (typeof AGENT_TOOL_NAMES)[number];

export const AGENT_TOOL_ERROR_CODES = [
  "INVALID_TOOL_ARGUMENTS",
  "UNKNOWN_TOOL",
  "INVALID_TOOL_RESULT",
  "DETERMINISTIC_VERIFICATION_FAILED",
] as const;

export type AgentToolErrorCode = (typeof AGENT_TOOL_ERROR_CODES)[number];

export const AGENT_UNAVAILABLE_CODE_PREFIX = "UNAVAILABLE";

export class AgentToolError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "AgentToolError";
    this.code = code;
  }
}

const priceSelectionSchema = z.strictObject({
  field: z.enum(["modal", "min", "max"]).default("modal"),
  date: z.iso.date().optional(),
  grade: z.string().min(1).max(200).optional(),
});

const searchMarketsArgumentsSchema = z.strictObject({
  query: z.string().min(1).max(200).optional(),
  state: z.string().min(1).max(100).optional(),
  district: z.string().min(1).max(100).optional(),
  commodityId: z.string().min(1).max(200).optional(),
  commodityQuery: z.string().min(1).max(200).optional(),
  grade: z.string().min(1).max(200).optional(),
  date: z.iso.date().optional(),
  limit: z.int().positive().max(50).default(20),
});

const calculateRouteArgumentsSchema = z.strictObject({
  originMarketId: z.string().min(1).max(200),
  destinationMarketId: z.string().min(1).max(200),
  commodityId: z.string().min(1).max(200),
  quantityKg: z.int().positive().max(MAX_ROUTE_QUANTITY_KG),
  priceSelection: priceSelectionSchema.optional(),
  storageDays: z.int().nonnegative().max(MAX_STORAGE_DAYS).optional(),
  applyStorageShrinkage: z.boolean().optional(),
});

const compareRoutesArgumentsSchema = z
  .strictObject({
    originMarketId: z.string().min(1).max(200).optional(),
    originLocation: z.string().min(1).max(200).optional(),
    commodityId: z.string().min(1).max(200),
    quantityKg: z.int().positive().max(MAX_ROUTE_QUANTITY_KG),
    destinationMarketIds: z
      .array(z.string().min(1).max(200))
      .min(2)
      .max(4)
      .refine((ids) => new Set(ids).size === ids.length),
    priceSelection: priceSelectionSchema.optional(),
    storageDays: z.int().nonnegative().max(MAX_STORAGE_DAYS).optional(),
    applyStorageShrinkage: z.boolean().optional(),
  })
  // A seller origin is either a snapshot market or a geographic place. It is
  // never both, and never neither.
  .refine(
    (args) =>
      (args.originMarketId === undefined) !==
      (args.originLocation === undefined),
    { message: "Provide exactly one origin: originMarketId or originLocation" },
  );

const runScenarioArgumentsSchema = z.strictObject({
  originMarketId: z.string().min(1).max(200),
  destinationMarketId: z.string().min(1).max(200),
  commodityId: z.string().min(1).max(200),
  quantityKg: z.int().positive().max(MAX_ROUTE_QUANTITY_KG),
  destinationPriceRupeesPerQtl: z
    .string()
    .min(1)
    .max(50)
    .optional(),
  freightRupeesPerTonneKm: z
    .string()
    .min(1)
    .max(50)
    .optional(),
  priceSelection: priceSelectionSchema.optional(),
  storageDays: z.int().nonnegative().max(MAX_STORAGE_DAYS).optional(),
  applyStorageShrinkage: z.boolean().optional(),
});

const getProvenanceArgumentsSchema = z.strictObject({
  includeDecisionArtifact: z.boolean().optional(),
});

// The route and artifact verifiers use the bundled snapshot and location registry.
// Search, provenance, and comparisons must use that same immutable dataset, even
// when a newer runtime repository has been activated for the overview.
const locationRegistry = parseMarketLocationRegistry(marketLocationsJson);

const emptyArgumentsSchema = z.strictObject({});

const toolArgumentSchemas = {
  search_markets: searchMarketsArgumentsSchema,
  calculate_route: calculateRouteArgumentsSchema,
  compare_routes: compareRoutesArgumentsSchema,
  run_scenario: runScenarioArgumentsSchema,
  get_assumptions: emptyArgumentsSchema,
  get_provenance: getProvenanceArgumentsSchema,
} as const;

export const AgentToolRequestSchemas = toolArgumentSchemas;

const searchMarketsResultSchema = z.strictObject({
  status: z.literal("available"),
  totalMatches: z.int().nonnegative(),
  returned: z.int().nonnegative(),
  rows: z.array(
    z.strictObject({
      observationId: z.string().min(1),
      marketId: z.string().min(1),
      marketName: z.string().min(1),
      district: z.string().min(1),
      state: z.string().min(1),
      commodityId: z.string().min(1),
      commodityName: z.string().min(1),
      commodityVariety: z.string().nullable(),
      grade: z.string().min(1),
      observationDate: z.iso.date(),
      minPaisePerQtl: z.int().positive(),
      modalPaisePerQtl: z.int().positive(),
      maxPaisePerQtl: z.int().positive(),
      sourceId: z.string().min(1),
      hasValidatedCoordinates: z.boolean(),
    }),
  ),
});

const unavailableResultSchema = z.strictObject({
  status: z.literal("unavailable"),
  reason: z.string().min(1),
  code: z.string().min(1),
});

const calculateRouteResultSchema = z.strictObject({
  status: z.literal("available"),
  route: RouteResultSchema,
});

const agentComparisonResultSchema = z.strictObject({
  objective: z.literal(COMPARISON_OBJECTIVE),
  tieBreakerPolicy: z.array(z.enum(COMPARISON_TIE_BREAKER_POLICY)).length(
    COMPARISON_TIE_BREAKER_POLICY.length,
  ),
  request: ComparisonRequestSchema,
  rankedCandidates: z.array(ComparisonCandidateSchema).min(2).max(4),
  recommendation: RecommendationSchema,
  evidence: EvidenceGradeSchema,
  verification: DecisionVerificationResultSchema,
  artifactVerification: ArtifactVerificationResultSchema,
  decisionArtifact: DecisionArtifactSchema,
  decisionId: z.string().min(1),
  decisionLink: z.string().startsWith("/decision/"),
  provenance: ComparisonProvenanceSchema,
  createdAt: z.iso.datetime({ offset: true }),
});

const agentScenarioResultSchema = ScenarioResultSchema.extend({
  baselineDecisionId: z.string().min(1).nullable(),
  baselineDecisionLink: z.string().startsWith("/decision/").nullable(),
});

const getAssumptionsResultSchema = z.strictObject({
  registryVersion: z.string().min(1),
  publishedAt: z.iso.datetime({ offset: true }),
  currency: z.literal("INR"),
  assumptionCount: z.int().nonnegative(),
  assumptions: z.array(z.record(z.string(), z.unknown())),
});

const getProvenanceResultSchema = z.strictObject({
  snapshot: z.record(z.string(), z.unknown()),
  source: z.record(z.string(), z.unknown()),
  snapshotHashVerifiedAtLoad: z.literal(true),
  sourcePayloadHashVerifiedAtLoad: z.literal(true),
  assumptionRegistry: z.strictObject({
    registryVersion: z.string().min(1),
    publishedAt: z.iso.datetime({ offset: true }),
    currency: z.literal("INR"),
  }),
  marketLocations: z.strictObject({
    schemaVersion: z.string().min(1),
    generatedAt: z.iso.datetime({ offset: true }),
    sourceId: z.string().min(1),
    publisher: z.string().min(1),
    geocoder: z.string().min(1),
    license: z.string().min(1),
    runtimeGeocoding: z.literal(false),
    resolvedMarketCount: z.int().nonnegative(),
    unresolvedMarketCount: z.int().nonnegative(),
  }),
  decisionArtifact: z
    .strictObject({
      status: z.literal("available"),
      decisionId: z.string().min(1),
      decisionLink: z.string().startsWith("/decision/"),
      artifactVersion: z.string().min(1),
      createdAt: z.iso.datetime({ offset: true }),
      generator: z.string().min(1),
    })
    .or(
      z.strictObject({
        status: z.literal("unavailable"),
        reason: z.string().min(1),
      }),
    ),
});

export type AgentToolExecutionContext = {
  lastComparison?: DecisionArtifact | null;
  lastComparisonRequest?: z.infer<typeof ComparisonRequestSchema> | null;
};

export type AgentToolExecution = {
  ok: boolean;
  output: string;
  display?: Record<string, unknown>;
  authoritative?: {
    decisionArtifact?: DecisionArtifact | null;
    comparisonRequest?: z.infer<typeof ComparisonRequestSchema> | null;
  };
};

function zodIssues(error: z.ZodError) {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join("."),
    message: issue.message,
  }));
}

function unavailable(code: string, reason: string): AgentToolExecution {
  const display = {
    kind: "unavailable",
    code,
    reason,
  };
  return {
    ok: true,
    display,
    output: JSON.stringify(
      unavailableResultSchema.parse({ status: "unavailable", reason, code }),
    ),
  };
}

function deterministicFailure(message: string): AgentToolExecution {
  return {
    ok: false,
    display: { kind: "error", code: "DETERMINISTIC_VERIFICATION_FAILED" },
    output: JSON.stringify({
      status: "error",
      error: {
        code: "DETERMINISTIC_VERIFICATION_FAILED",
        message,
      },
    }),
  };
}

function knownToolDisplay(name: AgentToolName): Record<string, unknown> {
  const labels: Record<AgentToolName, string> = {
    search_markets: "Searching eligible markets",
    calculate_route: "Calculating route economics",
    compare_routes: "Comparing destinations",
    run_scenario: "Running deterministic scenario",
    get_assumptions: "Reading versioned assumptions",
    get_provenance: "Collecting provenance",
  };
  return { kind: "tool", toolName: name, label: labels[name] };
}

function parsePriceOverride(value: string): number {
  const paise = parseRupeesToIntegerPaise(value);
  if (paise === null || paise <= 0 || paise > MAX_PRICE_OVERRIDE_PAISE_PER_QTL) {
    throw new AgentToolError(
      "INVALID_TOOL_ARGUMENTS",
      "Price override must be a positive rupee amount with at most two decimals",
    );
  }
  return paise;
}

function parseFreightOverride(value: string): number {
  const paise = parseRupeesToIntegerPaise(value);
  if (
    paise === null ||
    paise < 0 ||
    paise > MAX_FREIGHT_OVERRIDE_PAISE_PER_TONNE_KM
  ) {
    throw new AgentToolError(
      "INVALID_TOOL_ARGUMENTS",
      "Freight override must be a non-negative rupee amount with at most two decimals",
    );
  }
  return paise;
}

/**
 * Substring match that also accepts a simple plural or singular form, so a
 * question about "onions" reaches the canonical commodity name "Onion". The
 * match stays a substring test; it never guesses an unrelated commodity.
 */
function matchesSearchText(value: string, needle: string): boolean {
  if (value.includes(needle)) {
    return true;
  }
  if (needle.length < 4) {
    return false;
  }
  if (needle.endsWith("es") && value.includes(needle.slice(0, -2))) {
    return true;
  }
  if (needle.endsWith("s") && value.includes(needle.slice(0, -1))) {
    return true;
  }
  return value.includes(`${needle}s`) || value.includes(`${needle}es`);
}

function executeSearchMarkets(raw: unknown): AgentToolExecution {
  const parsed = searchMarketsArgumentsSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AgentToolError(
      "INVALID_TOOL_ARGUMENTS",
      `search_markets arguments are invalid: ${JSON.stringify(zodIssues(parsed.error))}`,
    );
  }
  const args = parsed.data;

  try {
    if (args.commodityId !== undefined) {
      economicsContext().repository.getCommodityById(args.commodityId);
    }

    const observations = economicsContext().repository.getPriceObservations();
    const query = args.query?.trim().toLowerCase();
    const commodityQuery = args.commodityQuery?.trim().toLowerCase();
    // Resolve exact commodity names across the snapshot before applying other
    // filters, so a location with only pineapple cannot match an apple query.
    const exactCommodityNames = new Set(
      commodityQuery === undefined ? [] : economicsContext().repository.listCommodities()
        .map((commodity) => commodity.name.toLowerCase())
        .filter((name) => commodityQuery === name || commodityQuery === `${name}s` || commodityQuery === `${name}es`),
    );
    const matches = observations.filter((observation) => {
      if (observation.market.state.trim().toLowerCase() !== "maharashtra") return false;
      if (query !== undefined && ![
        observation.market.name,
        observation.market.district,
        observation.market.state,
        observation.market.id,
      ].some((value) => matchesSearchText(value.toLowerCase(), query))) {
        return false;
      }
      if (args.state !== undefined && observation.market.state.toLowerCase() !== args.state.trim().toLowerCase()) {
        return false;
      }
      if (
        args.district !== undefined &&
        observation.market.district.toLowerCase() !== args.district.trim().toLowerCase()
      ) {
        return false;
      }
      if (args.commodityId !== undefined && observation.commodityId !== args.commodityId) {
        return false;
      }
      if (
        commodityQuery !== undefined &&
        (exactCommodityNames.size > 0
          ? !exactCommodityNames.has(observation.commodity.name.toLowerCase())
          : ![
              observation.commodity.name,
              observation.commodity.variety ?? "",
            ].some((value) => matchesSearchText(value.toLowerCase(), commodityQuery)))
      ) {
        return false;
      }
      if (args.grade !== undefined && observation.grade !== args.grade) {
        return false;
      }
      if (args.date !== undefined && observation.date !== args.date) {
        return false;
      }
      return true;
    });

    if (matches.length === 0) {
      return unavailable(
        "NO_PRICE_OBSERVATION",
        "No validated observations match these filters",
      );
    }

    const sorted = [...matches].sort((left, right) => {
      return (
        left.market.name.localeCompare(right.market.name) ||
        left.commodity.name.localeCompare(right.commodity.name) ||
        left.grade.localeCompare(right.grade) ||
        left.date.localeCompare(right.date) ||
        left.id.localeCompare(right.id)
      );
    });

    const rows = sorted.slice(0, args.limit).map((observation) => ({
      observationId: observation.id,
      marketId: observation.marketId,
      marketName: observation.market.name,
      district: observation.market.district,
      state: observation.market.state,
      commodityId: observation.commodityId,
      commodityName: observation.commodity.name,
      commodityVariety: observation.commodity.variety ?? null,
      grade: observation.grade,
      observationDate: observation.date,
      minPaisePerQtl: observation.minPaisePerQtl,
      modalPaisePerQtl: observation.modalPaisePerQtl,
      maxPaisePerQtl: observation.maxPaisePerQtl,
      sourceId: observation.sourceId,
      hasValidatedCoordinates: economicsContext().locationByMarketId.has(observation.marketId),
    }));

    return {
      ok: true,
      display: {
        ...knownToolDisplay("search_markets"),
        totalMatches: matches.length,
        returned: rows.length,
      },
      output: JSON.stringify(
        searchMarketsResultSchema.parse({
          status: "available",
          totalMatches: matches.length,
          returned: rows.length,
          rows,
        }),
      ),
    };
  } catch (error) {
    if (error instanceof MarketRepositoryError) {
      return unavailable(error.code, error.message);
    }
    throw error;
  }
}

async function executeCalculateRoute(raw: unknown): Promise<AgentToolExecution> {
  const parsed = calculateRouteArgumentsSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AgentToolError(
      "INVALID_TOOL_ARGUMENTS",
      `calculate_route arguments are invalid: ${JSON.stringify(zodIssues(parsed.error))}`,
    );
  }

  try {
    const route = await calculateRouteEconomics({
      originMarketId: parsed.data.originMarketId,
      destinationMarketId: parsed.data.destinationMarketId,
      commodityId: parsed.data.commodityId,
      quantityKg: parsed.data.quantityKg,
      ...(parsed.data.priceSelection === undefined
        ? {}
        : { priceSelection: parsed.data.priceSelection }),
      ...(parsed.data.storageDays === undefined
        ? {}
        : { storageDays: parsed.data.storageDays }),
      ...(parsed.data.applyStorageShrinkage === undefined
        ? {}
        : { applyStorageShrinkage: parsed.data.applyStorageShrinkage }),
    });

    const result = calculateRouteResultSchema.parse({
      status: "available",
      route,
    });

    return {
      ok: true,
      display: {
        ...knownToolDisplay("calculate_route"),
        destinationMarketId: route.destination.id,
        destinationMarketName: route.destination.name,
        pricePaisePerQtl: route.price.paisePerQtl,
        netRealizationPaise: route.netRealizationPaise,
        netPerKgPaise: route.netPerKg.roundedPaise,
        totalSellerBorneCostPaise: route.totalSellerBorneCostPaise,
        totalBuyerBorneCostPaise: route.totalBuyerBorneCostPaise,
        distanceMetres: route.distance.metres,
        observationDate: route.price.date,
      },
      output: JSON.stringify(result),
    };
  } catch (error) {
    if (error instanceof RouteEconomicsError) {
      return unavailable(error.code, error.message);
    }
    throw error;
  }
}

async function executeCompareRoutes(raw: unknown): Promise<AgentToolExecution> {
  const parsed = compareRoutesArgumentsSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AgentToolError(
      "INVALID_TOOL_ARGUMENTS",
      `compare_routes arguments are invalid: ${JSON.stringify(zodIssues(parsed.error))}`,
    );
  }

  try {
    // A named place resolves to validated coordinates. The seller's origin is a
    // geographic location and never has to be a market in the snapshot.
    const resolvedOrigin =
      parsed.data.originLocation === undefined
        ? undefined
        : resolveOriginLocation(parsed.data.originLocation);
    if (resolvedOrigin !== undefined && resolvedOrigin.status !== "resolved") {
      return unavailable("ORIGIN_UNAVAILABLE", resolvedOrigin.message);
    }

    const comparison = await compareRouteDestinations({
      ...(resolvedOrigin === undefined
        ? { originMarketId: parsed.data.originMarketId ?? "" }
        : { origin: resolvedOrigin.origin }),
      commodityId: parsed.data.commodityId,
      quantityKg: parsed.data.quantityKg,
      destinationMarketIds: parsed.data.destinationMarketIds,
      ...(parsed.data.priceSelection === undefined
        ? {}
        : { priceSelection: parsed.data.priceSelection }),
      ...(parsed.data.storageDays === undefined
        ? {}
        : { storageDays: parsed.data.storageDays }),
      ...(parsed.data.applyStorageShrinkage === undefined
        ? {}
        : { applyStorageShrinkage: parsed.data.applyStorageShrinkage }),
    });

    const verification = verifyDecisionEvidence(comparison);
    if (!verification.passed) {
      return deterministicFailure(
        "Deterministic comparison verification failed; no recommendation is available",
      );
    }

    const createdAt = economicsContext().repository.getSnapshotMetadata().capturedAt;
    const decisionArtifact = createDecisionArtifact({ comparison, createdAt });
    const artifactVerification = verifyDecisionArtifact(decisionArtifact);
    if (!artifactVerification.passed) {
      return deterministicFailure(
        "Decision Artifact verification failed; no recommendation is available",
      );
    }

    const recommendation = comparison.recommendation;
    const recommendedCandidate =
      comparison.candidates.find(
        (candidate) =>
          candidate.route.destination.id === recommendation.destinationMarketId,
      ) ?? comparison.candidates[0];
    const runnerUp =
      comparison.candidates.find((candidate) => candidate.rank === 2) ?? null;

    const modelResult = {
      status: "available",
      objective: COMPARISON_OBJECTIVE,
      request: comparison.request,
      recommendation: {
        destinationMarketId: recommendation.destinationMarketId,
        destinationMarketName: recommendation.destinationMarketName,
        rank: recommendation.rank,
        pricePaisePerQtl: recommendation.pricePaisePerQtl,
        sellerCostPaise: recommendation.totalSellerBorneCostPaise,
        buyerCostPaise:
          recommendedCandidate?.route.totalBuyerBorneCostPaise ?? 0,
        netRealizationPaise: recommendation.netRealizationPaise,
        netPerKgPaise: recommendation.netPerKgPaise,
        distanceMetres: recommendation.distanceMetres,
        distanceMethod: recommendedCandidate?.route.distance.method ?? null,
        observationDate: recommendedCandidate?.route.price.date ?? null,
      },
      runnerUp:
        runnerUp === null
          ? null
          : {
              destinationMarketId: runnerUp.route.destination.id,
              destinationMarketName: runnerUp.route.destination.name,
              netRealizationPaise: runnerUp.route.netRealizationPaise,
              netPerKgPaise: runnerUp.route.netPerKg.roundedPaise,
              gapPaise:
                recommendation.netRealizationPaise -
                runnerUp.route.netRealizationPaise,
            },
      candidates: comparison.candidates.map((candidate) => ({
        rank: candidate.rank,
        marketId: candidate.route.destination.id,
        marketName: candidate.route.destination.name,
        pricePaisePerQtl: candidate.route.price.paisePerQtl,
        sellerCostPaise: candidate.route.totalSellerBorneCostPaise,
        buyerCostPaise: candidate.route.totalBuyerBorneCostPaise,
        netRealizationPaise: candidate.route.netRealizationPaise,
        netPerKgPaise: candidate.route.netPerKg.roundedPaise,
        distanceMetres: candidate.route.distance.metres,
        distanceMethod: candidate.route.distance.method,
      })),
      evidence: comparison.evidence,
      verification: {
        passed: verification.passed,
        failedCheckIds: verification.failedCheckIds,
      },
      artifact: {
        decisionId: decisionArtifact.decisionId,
        decisionLink: `/decision/${decisionArtifact.decisionId}`,
        verificationPassed: artifactVerification.passed,
      },
      provenance: {
        snapshotCapturedAt: comparison.provenance.snapshot.capturedAt,
        snapshotSha256: comparison.provenance.snapshot.sha256,
      },
      authority: "deterministic comparison engine",
    };

    const result = agentComparisonResultSchema.parse({
      objective: COMPARISON_OBJECTIVE,
      tieBreakerPolicy: [...COMPARISON_TIE_BREAKER_POLICY],
      request: comparison.request,
      rankedCandidates: comparison.candidates,
      recommendation: comparison.recommendation,
      evidence: comparison.evidence,
      verification,
      artifactVerification,
      decisionArtifact,
      decisionId: decisionArtifact.decisionId,
      decisionLink: `/decision/${decisionArtifact.decisionId}`,
      provenance: comparison.provenance,
      createdAt: decisionArtifact.metadata.createdAt,
    });

    return {
      ok: true,
      display: {
        ...knownToolDisplay("compare_routes"),
        decisionId: decisionArtifact.decisionId,
        decisionLink: `/decision/${decisionArtifact.decisionId}`,
        destinationMarketId: recommendation.destinationMarketId,
        destinationMarketName: recommendation.destinationMarketName,
        pricePaisePerQtl: recommendation.pricePaisePerQtl,
        totalSellerBorneCostPaise: recommendation.totalSellerBorneCostPaise,
        netRealizationPaise: recommendation.netRealizationPaise,
        netPerKgPaise: recommendation.netPerKgPaise,
        distanceMetres: recommendation.distanceMetres,
        evidenceLevel: comparison.evidence.level,
        observationDate: recommendedCandidate?.route.price.date ?? null,
        snapshotCapturedAt: comparison.provenance.snapshot.capturedAt,
        totalBuyerBorneCostPaise:
          recommendedCandidate?.route.totalBuyerBorneCostPaise ?? null,
        candidates: comparison.candidates.map((candidate) => ({
          rank: candidate.rank,
          marketId: candidate.route.destination.id,
          marketName: candidate.route.destination.name,
          pricePaisePerQtl: candidate.route.price.paisePerQtl,
          sellerCostPaise: candidate.route.totalSellerBorneCostPaise,
          buyerCostPaise: candidate.route.totalBuyerBorneCostPaise,
          netRealizationPaise: candidate.route.netRealizationPaise,
          netPerKgPaise: candidate.route.netPerKg.roundedPaise,
          distanceMetres: candidate.route.distance.metres,
        })),
        authority: "deterministic comparison engine",
      },
      output: JSON.stringify(result),
      authoritative: {
        decisionArtifact,
        comparisonRequest: comparison.request,
      },
    };
  } catch (error) {
    if (error instanceof RouteEconomicsError) {
      return unavailable(error.code, error.message);
    }
    if (error instanceof MarketRepositoryError) {
      return unavailable(error.code, error.message);
    }
    throw error;
  }
}

async function executeRunScenario(
  raw: unknown,
  context: AgentToolExecutionContext,
): Promise<AgentToolExecution> {
  const parsed = runScenarioArgumentsSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AgentToolError(
      "INVALID_TOOL_ARGUMENTS",
      `run_scenario arguments are invalid: ${JSON.stringify(zodIssues(parsed.error))}`,
    );
  }

  let destinationPricePaisePerQtl: number | undefined;
  let freightPaisePerTonneKm: number | undefined;

  try {
    if (parsed.data.destinationPriceRupeesPerQtl !== undefined) {
      destinationPricePaisePerQtl = parsePriceOverride(
        parsed.data.destinationPriceRupeesPerQtl,
      );
    }
    if (parsed.data.freightRupeesPerTonneKm !== undefined) {
      freightPaisePerTonneKm = parseFreightOverride(
        parsed.data.freightRupeesPerTonneKm,
      );
    }

    const scenarioRequest = {
      originMarketId: parsed.data.originMarketId,
      destinationMarketId: parsed.data.destinationMarketId,
      commodityId: parsed.data.commodityId,
      quantityKg: parsed.data.quantityKg,
      ...(parsed.data.priceSelection === undefined
        ? {}
        : { priceSelection: parsed.data.priceSelection }),
      // Shrinkage needs a storage duration in the baseline. Otherwise days
      // represent the what-if override only and must not affect the baseline.
      ...(parsed.data.applyStorageShrinkage === true && parsed.data.storageDays !== undefined
        ? { storageDays: parsed.data.storageDays }
        : {}),
      ...(parsed.data.applyStorageShrinkage === undefined
        ? {}
        : { applyStorageShrinkage: parsed.data.applyStorageShrinkage }),
    };

    const scenario = await calculateScenario({
      baseline: scenarioRequest,
      overrides: {
        ...(destinationPricePaisePerQtl === undefined
          ? {}
          : { destinationPricePaisePerQtl }),
        ...(freightPaisePerTonneKm === undefined
          ? {}
          : { freightPaisePerTonneKm }),
        ...(parsed.data.storageDays === undefined
          ? {}
          : { storageDays: parsed.data.storageDays }),
      },
    });

    const baselineArtifact = context.lastComparison ?? null;
    const baselineRequest = context.lastComparisonRequest ?? null;
    const baselineMatches =
      baselineArtifact !== null &&
      baselineRequest !== null &&
      baselineRequest.originMarketId === parsed.data.originMarketId &&
      baselineRequest.commodityId === parsed.data.commodityId &&
      baselineRequest.quantityKg === parsed.data.quantityKg &&
      baselineRequest.destinationMarketIds.includes(parsed.data.destinationMarketId);

    const baselineDecisionId = baselineMatches
      ? baselineArtifact.decisionId
      : null;

    const result = agentScenarioResultSchema.parse({
      ...scenario,
      baselineDecisionId,
      baselineDecisionLink:
        baselineDecisionId === null
          ? null
          : `/decision/${baselineDecisionId}`,
    });

    return {
      ok: true,
      display: {
        ...knownToolDisplay("run_scenario"),
        baselineDecisionId,
        baselineDecisionLink:
          baselineDecisionId === null ? null : `/decision/${baselineDecisionId}`,
        destinationMarketId: scenario.scenario.destination.id,
        destinationMarketName: scenario.scenario.destination.name,
        baselineNetRealizationPaise: scenario.baseline.netRealizationPaise,
        scenarioNetRealizationPaise: scenario.scenario.netRealizationPaise,
        deltaNetRealizationPaise: scenario.deltas.netRealizationPaise,
        deltaNetPerKgPaise: scenario.deltas.netPerKgPaise,
        appliedPricePaisePerQtl: scenario.assumptions.price.appliedPaisePerQuintal,
        appliedFreightPaisePerTonneKm:
          scenario.assumptions.freight.appliedValuePaisePerTonneKm,
        storageDays: scenario.assumptions.storage?.storageDays ?? null,
        authority: "deterministic scenario engine",
      },
      output: JSON.stringify(result),
    };
  } catch (error) {
    if (error instanceof RouteEconomicsError) {
      return unavailable(error.code, error.message);
    }
    if (error instanceof MarketRepositoryError) {
      return unavailable(error.code, error.message);
    }
    throw error;
  }
}

function executeGetAssumptions(raw: unknown): AgentToolExecution {
  const parsed = emptyArgumentsSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AgentToolError(
      "INVALID_TOOL_ARGUMENTS",
      `get_assumptions arguments are invalid: ${JSON.stringify(zodIssues(parsed.error))}`,
    );
  }

  const result = getAssumptionsResultSchema.parse({
    registryVersion: assumptionRegistry.registryVersion,
    publishedAt: assumptionRegistry.publishedAt,
    currency: assumptionRegistry.currency,
    assumptionCount: assumptionRegistry.assumptions.length,
    assumptions: assumptionRegistry.assumptions,
  });

  return {
    ok: true,
    display: {
      ...knownToolDisplay("get_assumptions"),
      registryVersion: assumptionRegistry.registryVersion,
      assumptionCount: assumptionRegistry.assumptions.length,
      evidenceKinds: [
        ...new Set(
          assumptionRegistry.assumptions.map((assumption) => assumption.evidenceKind),
        ),
      ].sort(),
    },
    output: JSON.stringify(result),
  };
}

function executeGetProvenance(
  raw: unknown,
  context: AgentToolExecutionContext,
): AgentToolExecution {
  const parsed = getProvenanceArgumentsSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AgentToolError(
      "INVALID_TOOL_ARGUMENTS",
      `get_provenance arguments are invalid: ${JSON.stringify(zodIssues(parsed.error))}`,
    );
  }

  const includeArtifact = parsed.data.includeDecisionArtifact ?? true;
  const artifact = includeArtifact ? context.lastComparison ?? null : null;

  const result = getProvenanceResultSchema.parse({
    snapshot: economicsContext().repository.getSnapshotMetadata(),
    source: economicsContext().repository.getSourceMetadata(),
    snapshotHashVerifiedAtLoad: true,
    sourcePayloadHashVerifiedAtLoad: true,
    assumptionRegistry: {
      registryVersion: assumptionRegistry.registryVersion,
      publishedAt: assumptionRegistry.publishedAt,
      currency: assumptionRegistry.currency,
    },
    marketLocations: {
      schemaVersion: locationRegistry.schemaVersion,
      generatedAt: LOCATION_GENERATED_AT,
      sourceId: locationRegistry.sourceMetadata.id,
      publisher: locationRegistry.sourceMetadata.publisher,
      geocoder: locationRegistry.sourceMetadata.geocoder,
      license: locationRegistry.sourceMetadata.license,
      runtimeGeocoding: locationRegistry.sourceMetadata.runtimeGeocoding,
      resolvedMarketCount: economicsContext().locationByMarketId.size,
      unresolvedMarketCount: economicsContext().snapshot.markets.length - economicsContext().locationByMarketId.size,
    },
    decisionArtifact:
      artifact === null
        ? {
            status: "unavailable",
            reason:
              "No verified Decision Artifact has been produced in this agent run",
          }
        : {
            status: "available",
            decisionId: artifact.decisionId,
            decisionLink: `/decision/${artifact.decisionId}`,
            artifactVersion: artifact.artifactVersion,
            createdAt: artifact.metadata.createdAt,
            generator: artifact.metadata.generator,
          },
  });

  return {
    ok: true,
    display: {
      ...knownToolDisplay("get_provenance"),
      snapshotCapturedAt: result.snapshot.capturedAt,
      snapshotSha256: result.snapshot.sha256,
      sourceId: result.source.id,
      decisionId: artifact?.decisionId ?? null,
    },
    output: JSON.stringify(result),
  };
}

export function listAgentTools(): Array<{
  type: "function";
  name: AgentToolName;
  description: string;
  parameters: Record<string, unknown>;
}> {
  return [
    {
      type: "function",
      name: "search_markets",
      description:
        "Search validated market price observations. Use this once to discover canonical market and commodity IDs. Do not use it to rank or compare destinations.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          query: { type: "string", maxLength: 200 },
          state: { type: "string", maxLength: 100 },
          district: { type: "string", maxLength: 100 },
          commodityId: { type: "string", maxLength: 200 },
          commodityQuery: { type: "string", maxLength: 200 },
          grade: { type: "string", maxLength: 200 },
          date: { type: "string", format: "date" },
          limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
        },
      },
    },
    {
      type: "function",
      name: "calculate_route",
      description:
        "Calculate deterministic route economics for one destination using the existing route engine.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          originMarketId: { type: "string", maxLength: 200 },
          destinationMarketId: { type: "string", maxLength: 200 },
          commodityId: { type: "string", maxLength: 200 },
          quantityKg: { type: "integer", minimum: 1 },
          priceSelection: {
            type: "object",
            additionalProperties: false,
            properties: {
              field: { type: "string", enum: ["modal", "min", "max"], default: "modal" },
              date: { type: "string", format: "date" },
              grade: { type: "string", maxLength: 200 },
            },
          },
          storageDays: { type: "integer", minimum: 0 },
          applyStorageShrinkage: { type: "boolean" },
        },
        required: [
          "originMarketId",
          "destinationMarketId",
          "commodityId",
          "quantityKg",
        ],
      },
    },
    {
      type: "function",
      name: "compare_routes",
      description:
        "Compare 2 to 4 candidate destinations and return the deterministic ranked recommendation and Decision Artifact. Use this for any where-to-sell, recommendation, ranking, or net realization comparison request.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          originMarketId: { type: "string", maxLength: 200 },
          originLocation: { type: "string", maxLength: 200 },
          commodityId: { type: "string", maxLength: 200 },
          quantityKg: { type: "integer", minimum: 1 },
          destinationMarketIds: {
            type: "array",
            minItems: 2,
            maxItems: 4,
            items: { type: "string", maxLength: 200 },
          },
          priceSelection: {
            type: "object",
            additionalProperties: false,
            properties: {
              field: { type: "string", enum: ["modal", "min", "max"], default: "modal" },
              date: { type: "string", format: "date" },
              grade: { type: "string", maxLength: 200 },
            },
          },
          storageDays: { type: "integer", minimum: 0 },
          applyStorageShrinkage: { type: "boolean" },
        },
        required: [
          "commodityId",
          "quantityKg",
          "destinationMarketIds",
        ],
      },
    },
    {
      type: "function",
      name: "run_scenario",
      description:
        "Run the existing deterministic scenario engine with destination price, freight, or storage overrides.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          originMarketId: { type: "string", maxLength: 200 },
          destinationMarketId: { type: "string", maxLength: 200 },
          commodityId: { type: "string", maxLength: 200 },
          quantityKg: { type: "integer", minimum: 1 },
          destinationPriceRupeesPerQtl: {
            type: "string",
            description: "Rupee string, converted to integer paise internally.",
          },
          freightRupeesPerTonneKm: {
            type: "string",
            description: "Rupee string, converted to integer paise internally.",
          },
          priceSelection: {
            type: "object",
            additionalProperties: false,
            properties: {
              field: { type: "string", enum: ["modal", "min", "max"], default: "modal" },
              date: { type: "string", format: "date" },
              grade: { type: "string", maxLength: 200 },
            },
          },
          storageDays: { type: "integer", minimum: 0 },
          applyStorageShrinkage: { type: "boolean" },
        },
        required: [
          "originMarketId",
          "destinationMarketId",
          "commodityId",
          "quantityKg",
        ],
      },
    },
    {
      type: "function",
      name: "get_assumptions",
      description:
        "Return the versioned assumption registry with evidence kind, payer, and scope.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {},
      },
    },
    {
      type: "function",
      name: "get_provenance",
      description:
        "Return snapshot, source, location, assumption, and Decision Artifact provenance from existing structures.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          includeDecisionArtifact: { type: "boolean" },
        },
      },
    },
  ];
}

export async function executeAgentTool(
  name: string,
  rawArguments: unknown,
  context: AgentToolExecutionContext = {},
): Promise<AgentToolExecution> {
  if (!AGENT_TOOL_NAMES.includes(name as AgentToolName)) {
    const execution: AgentToolExecution = {
      ok: false,
      display: { kind: "error", code: "UNKNOWN_TOOL" },
      output: JSON.stringify({
        status: "error",
        error: {
          code: "UNKNOWN_TOOL",
          message: "Tool is not in the MandiPilot registry",
        },
      }),
    };
    return execution;
  }

  let args: unknown = rawArguments;
  if (typeof args === "string") {
    try {
      args = JSON.parse(args);
    } catch {
      throw new AgentToolError(
        "INVALID_TOOL_ARGUMENTS",
        `${name} arguments must be valid JSON`,
      );
    }
  }

  try {
    switch (name as AgentToolName) {
      case "search_markets":
        return executeSearchMarkets(args);
      case "calculate_route":
        return await executeCalculateRoute(args);
      case "compare_routes":
        return await executeCompareRoutes(args);
      case "run_scenario":
        return await executeRunScenario(args, context);
      case "get_assumptions":
        return executeGetAssumptions(args);
      case "get_provenance":
        return executeGetProvenance(args, context);
      default:
        return {
          ok: false,
          display: { kind: "error", code: "UNKNOWN_TOOL" },
          output: JSON.stringify({
            status: "error",
            error: { code: "UNKNOWN_TOOL", message: "Unknown tool" },
          }),
        };
    }
  } catch (error) {
    if (error instanceof AgentToolError) {
      return {
        ok: false,
        display: { kind: "error", code: error.code, toolName: name },
        output: JSON.stringify({
          status: "error",
          error: { code: error.code, message: error.message },
        }),
      };
    }
    throw error;
  }
}

export function agentToolResultFromExecution(
  execution: AgentToolExecution,
): unknown {
  return JSON.parse(execution.output);
}