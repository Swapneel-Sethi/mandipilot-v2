import { economicsContext } from "./context.ts";
import { LOCATION_GENERATED_AT } from "../geo/supplemental-market-locations.ts";
import { z } from "zod";
import marketLocationsJson from "../../data/market-locations.json" with {
  type: "json",
};
import {
  assumptionRegistry,
  getAssumption,
} from "./assumptions.ts";
import {
  MAX_FREIGHT_OVERRIDE_PAISE_PER_TONNE_KM,
  MAX_PRICE_OVERRIDE_PAISE_PER_QTL,
  MAX_STORAGE_DAYS,
  RouteEconomicsError,
  type RouteResult,
  RouteResultSchema,
  RouteRequestSchema,
  calculateRouteEconomics,
} from "./route.ts";

export const SCENARIO_ENGINE_VERSION = "1.0.0" as const;
export const SCENARIO_ROUNDING = "half_away_from_zero" as const;

/** Break-even destination price search accepts the minimal integer price meeting target. */
export const SCENARIO_BREAK_EVEN_PRICE_POLICY =
  "minimal_integer_price_meeting_target" as const;

/** Break-even freight search accepts the maximal integer freight meeting target. */
export const SCENARIO_BREAK_EVEN_FREIGHT_POLICY =
  "maximal_integer_freight_meeting_target" as const;

const nonEmptyString = z.string().min(1).max(4_000);
const signedPaise = z.int();
const nonNegativePaise = z.int().nonnegative();

export const SCENARIO_ERROR_CODES = [
  "FREIGHT_OVERRIDE_NOT_APPLICABLE",
  "SCENARIO_INVARIANT_VIOLATION",
] as const;

export type ScenarioErrorCode = (typeof SCENARIO_ERROR_CODES)[number];

export class ScenarioEconomicsError extends Error {
  readonly code: ScenarioErrorCode;
  readonly details: Record<string, unknown>;

  constructor(
    code: ScenarioErrorCode,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "ScenarioEconomicsError";
    this.code = code;
    this.details = details;
  }
}

export const ScenarioBaselineSchema = RouteRequestSchema.omit({
  pricePaisePerQtlOverride: true,
  freightPaisePerTonneKmOverride: true,
});

export const ScenarioOverridesSchema = z.strictObject({
  destinationPricePaisePerQtl: z
    .int()
    .positive()
    .max(MAX_PRICE_OVERRIDE_PAISE_PER_QTL)
    .optional(),
  freightPaisePerTonneKm: z
    .int()
    .nonnegative()
    .max(MAX_FREIGHT_OVERRIDE_PAISE_PER_TONNE_KM)
    .optional(),
  storageDays: z.int().nonnegative().max(MAX_STORAGE_DAYS).optional(),
});

export const ScenarioRequestSchema = z.strictObject({
  baseline: ScenarioBaselineSchema,
  overrides: ScenarioOverridesSchema.default({}),
  targetNetRealizationPaise: z
    .int()
    .nonnegative()
    .max(Number.MAX_SAFE_INTEGER)
    .optional(),
});

export type ScenarioRequest = z.input<typeof ScenarioRequestSchema>;
export type ParsedScenarioRequest = z.infer<typeof ScenarioRequestSchema>;

const AppliedPriceSchema = z.strictObject({
  value: z.int().positive(),
  unit: z.literal("paise_per_quintal"),
});

const AppliedFreightSchema = z.strictObject({
  value: z.int().nonnegative(),
  unit: z.literal("paise_per_tonne_km"),
});

const AppliedStorageSchema = z.strictObject({
  value: z.int().nonnegative(),
  unit: z.literal("days"),
});

const ScenarioInputsSchema = z.strictObject({
  baseline: ScenarioBaselineSchema,
  overrides: z.strictObject({
    destinationPrice: AppliedPriceSchema.nullable(),
    freight: AppliedFreightSchema.nullable(),
    storageDays: AppliedStorageSchema.nullable(),
  }),
  targetNetRealizationPaise: signedPaise,
});

const ScenarioDeltasSchema = z.strictObject({
  grossSaleValuePaise: signedPaise,
  totalSellerBorneCostPaise: signedPaise,
  netRealizationPaise: signedPaise,
  netPerKgPaise: signedPaise,
  netPerQuintalPaise: signedPaise,
  netPerTonnePaise: signedPaise,
  rounding: z.literal(SCENARIO_ROUNDING),
});

const BreakEvenPriceComputedSchema = z.strictObject({
  status: z.literal("computed"),
  unit: z.literal("paise_per_quintal"),
  paisePerQuintal: z.int().positive(),
  perKg: z.strictObject({
    numerator: z.int().positive(),
    denominator: z.literal(100),
    unit: z.literal("paise_per_kg"),
  }),
  perTonne: z.strictObject({
    value: z.int().positive(),
    unit: z.literal("paise_per_tonne"),
  }),
  targetNetRealizationPaise: signedPaise,
  appliedNetRealizationPaise: signedPaise,
  roundingGapPaise: nonNegativePaise,
  roundingPolicy: z.literal(SCENARIO_BREAK_EVEN_PRICE_POLICY),
  validated: z.literal(true),
});

const BreakEvenPriceUnavailableSchema = z.strictObject({
  status: z.literal("unavailable"),
  unit: z.literal("paise_per_quintal"),
  targetNetRealizationPaise: signedPaise,
  reason: z.enum(["search_bound_exceeded", "no_feasible_price"]),
});

const BreakEvenFreightComputedSchema = z.strictObject({
  status: z.literal("computed"),
  unit: z.literal("paise_per_tonne_km"),
  paisePerTonneKm: z.int().nonnegative(),
  targetNetRealizationPaise: signedPaise,
  appliedNetRealizationPaise: signedPaise,
  roundingGapPaise: nonNegativePaise,
  roundingPolicy: z.literal(SCENARIO_BREAK_EVEN_FREIGHT_POLICY),
  validated: z.literal(true),
});

const BreakEvenFreightUnavailableSchema = z.strictObject({
  status: z.literal("unavailable"),
  unit: z.literal("paise_per_tonne_km"),
  targetNetRealizationPaise: signedPaise,
  reason: z.enum([
    "target_exceeds_zero_freight_net",
    "search_bound_exceeded",
    "freight_assumption_not_applied",
  ]),
});

const AssumptionReferenceSchema = z.strictObject({
  id: z.string().min(1),
  version: z.string().min(1),
  appliesTo: z.string().min(1),
});

const ScenarioAssumptionsSchema = z.strictObject({
  registryVersion: z.string().min(1),
  used: z.array(AssumptionReferenceSchema),
  freight: z.strictObject({
    assumptionId: z.string().min(1),
    version: z.string().min(1),
    unit: z.literal("paise_per_tonne_km"),
    registryValuePaisePerTonneKm: z.int().nonnegative(),
    appliedValuePaisePerTonneKm: z.int().nonnegative(),
    overridden: z.boolean(),
  }),
  storage: z
    .strictObject({
      assumptionId: z.string().min(1),
      version: z.string().min(1),
      unit: z.literal("paise_per_quintal_per_month"),
      registryValue: z.int().nonnegative(),
      storageDays: z.int().nonnegative(),
    })
    .nullable(),
  price: z.strictObject({
    observationId: z.string().min(1),
    date: z.iso.date(),
    grade: z.string().min(1),
    field: z.enum(["modal", "min", "max"]),
    unit: z.literal("paise_per_quintal"),
    baselinePaisePerQuintal: z.int().positive(),
    appliedPaisePerQuintal: z.int().positive(),
    overridden: z.boolean(),
  }),
});

const ScenarioProvenanceSchema = z.strictObject({
  snapshot: z.strictObject({
    schemaVersion: nonEmptyString,
    capturedAt: z.iso.datetime({ offset: true }),
    sha256: z.hash("sha256"),
    sourceId: nonEmptyString,
    sourceUrl: z.httpUrl(),
  }),
  marketLocations: z.strictObject({
    schemaVersion: nonEmptyString,
    generatedAt: z.iso.datetime({ offset: true }),
    sourceId: nonEmptyString,
    publisher: nonEmptyString,
    license: nonEmptyString,
  }),
  assumptions: z.strictObject({
    registryVersion: nonEmptyString,
    publishedAt: z.iso.datetime({ offset: true }),
    currency: z.literal("INR"),
  }),
});

export const ScenarioResultSchema = z.strictObject({
  engineVersion: z.literal(SCENARIO_ENGINE_VERSION),
  baseline: RouteResultSchema,
  scenario: RouteResultSchema,
  inputs: ScenarioInputsSchema,
  deltas: ScenarioDeltasSchema,
  breakEven: z.strictObject({
    targetNetRealizationPaise: signedPaise,
    destinationPrice: z.discriminatedUnion("status", [
      BreakEvenPriceComputedSchema,
      BreakEvenPriceUnavailableSchema,
    ]),
    freightRate: z.discriminatedUnion("status", [
      BreakEvenFreightComputedSchema,
      BreakEvenFreightUnavailableSchema,
    ]),
  }),
  assumptions: ScenarioAssumptionsSchema,
  provenance: ScenarioProvenanceSchema,
});

export type ScenarioResult = z.infer<typeof ScenarioResultSchema>;



function invariant(
  condition: boolean,
  message: string,
  details: Record<string, unknown> = {},
): asserts condition {
  if (!condition) {
    throw new ScenarioEconomicsError(
      "SCENARIO_INVARIANT_VIOLATION",
      message,
      details,
    );
  }
}

function roundSignedRatio(
  value: number,
  multiplier: number,
  divisor: number,
): number {
  const numerator = BigInt(value) * BigInt(multiplier);
  const negative = numerator < BigInt(0);
  const absolute = negative ? -numerator : numerator;
  const rounded =
    (absolute + BigInt(divisor) / BigInt(2)) / BigInt(divisor);
  return Number(negative ? -rounded : rounded);
}

async function attemptRoute(
  request: Parameters<typeof calculateRouteEconomics>[0],
): Promise<RouteResult | null> {
  try {
    return await calculateRouteEconomics(request);
  } catch (error) {
    if (
      error instanceof RouteEconomicsError &&
      (error.code === "NET_REALIZATION_NEGATIVE" ||
        error.code === "ARITHMETIC_OVERFLOW")
    ) {
      return null;
    }
    throw error;
  }
}

type BreakEvenPrice =
  | z.infer<typeof BreakEvenPriceComputedSchema>
  | z.infer<typeof BreakEvenPriceUnavailableSchema>;

async function findBreakEvenPrice(
  request: Parameters<typeof calculateRouteEconomics>[0],
  targetNetRealizationPaise: number,
): Promise<BreakEvenPrice> {
  const passes = async (price: number): Promise<RouteResult | null> => {
    const route = await attemptRoute({
      ...request,
      pricePaisePerQtlOverride: price,
    });
    return route !== null &&
      route.netRealizationPaise >= targetNetRealizationPaise
      ? route
      : null;
  };

  let high = 1;
  let highRoute = await passes(high);

  while (highRoute === null) {
    if (high >= MAX_PRICE_OVERRIDE_PAISE_PER_QTL) {
      return {
        status: "unavailable",
        unit: "paise_per_quintal",
        targetNetRealizationPaise,
        reason: "search_bound_exceeded",
      };
    }
    high = Math.min(high * 2, MAX_PRICE_OVERRIDE_PAISE_PER_QTL);
    highRoute = await passes(high);
  }

  let low = 1;
  let upper = high;

  while (low < upper) {
    const middle = Math.floor((low + upper) / 2);
    if ((await passes(middle)) !== null) {
      upper = middle;
    } else {
      low = middle + 1;
    }
  }

  const applied = await passes(low);
  invariant(
    applied !== null &&
      applied.netRealizationPaise >= targetNetRealizationPaise,
    "Break-even price does not reproduce the target net realization",
    { pricePaisePerQuintal: low, targetNetRealizationPaise },
  );

  if (low > 1) {
    const previous = await passes(low - 1);
    invariant(
      previous === null ||
        previous.netRealizationPaise < targetNetRealizationPaise,
      "Break-even price is not the minimal price meeting the target",
      { pricePaisePerQuintal: low, targetNetRealizationPaise },
    );
  }

  return {
    status: "computed",
    unit: "paise_per_quintal",
    paisePerQuintal: low,
    perKg: {
      numerator: low,
      denominator: 100,
      unit: "paise_per_kg",
    },
    perTonne: {
      value: low * 10,
      unit: "paise_per_tonne",
    },
    targetNetRealizationPaise,
    appliedNetRealizationPaise: applied.netRealizationPaise,
    roundingGapPaise:
      applied.netRealizationPaise - targetNetRealizationPaise,
    roundingPolicy: "minimal_integer_price_meeting_target",
    validated: true,
  };
}

type BreakEvenFreight =
  | z.infer<typeof BreakEvenFreightComputedSchema>
  | z.infer<typeof BreakEvenFreightUnavailableSchema>;

async function findBreakEvenFreight(
  request: Parameters<typeof calculateRouteEconomics>[0],
  targetNetRealizationPaise: number,
  freightApplicable: boolean,
): Promise<BreakEvenFreight> {
  const unavailable = (
    reason: z.infer<typeof BreakEvenFreightUnavailableSchema>["reason"],
  ): BreakEvenFreight => ({
    status: "unavailable",
    unit: "paise_per_tonne_km",
    targetNetRealizationPaise,
    reason,
  });

  if (!freightApplicable) {
    return unavailable("freight_assumption_not_applied");
  }

  const passes = async (rate: number): Promise<RouteResult | null> => {
    const route = await attemptRoute({
      ...request,
      freightPaisePerTonneKmOverride: rate,
    });
    return route !== null &&
      route.netRealizationPaise >= targetNetRealizationPaise
      ? route
      : null;
  };

  const zero = await passes(0);
  if (zero === null || zero.netRealizationPaise < targetNetRealizationPaise) {
    return unavailable("target_exceeds_zero_freight_net");
  }

  if (zero.netRealizationPaise === targetNetRealizationPaise) {
    return {
      status: "computed",
      unit: "paise_per_tonne_km",
      paisePerTonneKm: 0,
      targetNetRealizationPaise,
      appliedNetRealizationPaise: zero.netRealizationPaise,
      roundingGapPaise: 0,
      roundingPolicy: "maximal_integer_freight_meeting_target",
      validated: true,
    };
  }

  let low = 0;
  let high = 1;

  while (high <= MAX_FREIGHT_OVERRIDE_PAISE_PER_TONNE_KM) {
    if ((await passes(high)) === null) {
      break;
    }
    low = high;
    if (high === MAX_FREIGHT_OVERRIDE_PAISE_PER_TONNE_KM) {
      return unavailable("search_bound_exceeded");
    }
    high = Math.min(
      high * 2,
      MAX_FREIGHT_OVERRIDE_PAISE_PER_TONNE_KM,
    );
  }

  while (low + 1 < high) {
    const middle = Math.floor((low + high) / 2);
    if ((await passes(middle)) !== null) {
      low = middle;
    } else {
      high = middle;
    }
  }

  const applied = await passes(low);
  invariant(
    applied !== null &&
      applied.netRealizationPaise >= targetNetRealizationPaise,
    "Break-even freight does not reproduce the target net realization",
    { freightPaisePerTonneKm: low, targetNetRealizationPaise },
  );

  const next = await passes(low + 1);
  invariant(
    next === null ||
      next.netRealizationPaise < targetNetRealizationPaise,
    "Break-even freight is not the maximal rate meeting the target",
    { freightPaisePerTonneKm: low, targetNetRealizationPaise },
  );

  return {
    status: "computed",
    unit: "paise_per_tonne_km",
    paisePerTonneKm: low,
    targetNetRealizationPaise,
    appliedNetRealizationPaise: applied.netRealizationPaise,
    roundingGapPaise:
      applied.netRealizationPaise - targetNetRealizationPaise,
    roundingPolicy: "maximal_integer_freight_meeting_target",
    validated: true,
  };
}

function snapshotProvenance() {
  const snapshotSource = economicsContext().snapshot.sources[0];
  invariant(
    snapshotSource !== undefined,
    "Snapshot must include at least one official source",
  );

  return {
    schemaVersion: economicsContext().snapshot.schemaVersion,
    capturedAt: economicsContext().snapshot.metadata.capturedAt,
    sha256: economicsContext().snapshot.metadata.sha256,
    sourceId: snapshotSource.id,
    sourceUrl: snapshotSource.url,
  };
}

function locationProvenance() {
  return {
    schemaVersion: marketLocationsJson.schemaVersion,
    generatedAt: LOCATION_GENERATED_AT,
    sourceId: marketLocationsJson.sourceMetadata.id,
    publisher: marketLocationsJson.sourceMetadata.publisher,
    license: marketLocationsJson.sourceMetadata.license,
  };
}

export async function calculateScenario(
  input: ScenarioRequest,
): Promise<ScenarioResult> {
  const request = ScenarioRequestSchema.parse(input);
  const baseline = await calculateRouteEconomics(request.baseline);

  const scenarioRequest = {
    ...request.baseline,
    ...(request.overrides.storageDays === undefined
      ? {}
      : { storageDays: request.overrides.storageDays }),
    ...(request.overrides.destinationPricePaisePerQtl === undefined
      ? {}
      : {
          pricePaisePerQtlOverride:
            request.overrides.destinationPricePaisePerQtl,
        }),
    ...(request.overrides.freightPaisePerTonneKm === undefined
      ? {}
      : {
          freightPaisePerTonneKmOverride:
            request.overrides.freightPaisePerTonneKm,
        }),
  };

  const scenario = await calculateRouteEconomics(scenarioRequest);
  const freightApplicable = scenario.costLines.some(
    (line) => line.category === "freight",
  );

  if (
    request.overrides.freightPaisePerTonneKm !== undefined &&
    !freightApplicable
  ) {
    throw new ScenarioEconomicsError(
      "FREIGHT_OVERRIDE_NOT_APPLICABLE",
      "Freight override requires a route with an applicable freight assumption",
      { destinationMarketId: scenario.destination.id },
    );
  }

  const targetNetRealizationPaise =
    request.targetNetRealizationPaise ?? baseline.netRealizationPaise;

  const breakEvenPrice = await findBreakEvenPrice(
    scenarioRequest,
    targetNetRealizationPaise,
  );
  const breakEvenFreight = await findBreakEvenFreight(
    scenarioRequest,
    targetNetRealizationPaise,
    freightApplicable,
  );

  const quantityKg = baseline.quantity.requestedKg;
  const deltaNetRealizationPaise =
    scenario.netRealizationPaise - baseline.netRealizationPaise;
  const deltaSellerBorneCostPaise =
    scenario.totalSellerBorneCostPaise -
    baseline.totalSellerBorneCostPaise;
  const deltaGrossSaleValuePaise =
    scenario.grossSaleValuePaise - baseline.grossSaleValuePaise;

  const freightAssumption = getAssumption(
    "road-freight-national-benchmark",
  );
  const storageDays =
    scenarioRequest.storageDays ?? 0;
  const storageAssumption =
    storageDays > 0
      ? getAssumption("storage-mswc-bajari-proxy")
      : null;
  const usedAssumptions = [
    ...baseline.assumptions.used,
    ...scenario.assumptions.used,
  ]
    .filter(
      (entry, index, entries) =>
        entries.findIndex(
          (candidate) =>
            candidate.id === entry.id &&
            candidate.version === entry.version,
        ) === index,
    )
    .sort((left, right) => {
      if (left.id < right.id) {
        return -1;
      }
      if (left.id > right.id) {
        return 1;
      }
      return 0;
    });

  const result: ScenarioResult = {
    engineVersion: SCENARIO_ENGINE_VERSION,
    baseline,
    scenario,
    inputs: {
      baseline: request.baseline,
      overrides: {
        destinationPrice:
          request.overrides.destinationPricePaisePerQtl === undefined
            ? null
            : {
                value:
                  request.overrides.destinationPricePaisePerQtl,
                unit: "paise_per_quintal",
              },
        freight:
          request.overrides.freightPaisePerTonneKm === undefined
            ? null
            : {
                value: request.overrides.freightPaisePerTonneKm,
                unit: "paise_per_tonne_km",
              },
        storageDays:
          request.overrides.storageDays === undefined
            ? null
            : {
                value: request.overrides.storageDays,
                unit: "days",
              },
      },
      targetNetRealizationPaise,
    },
    deltas: {
      grossSaleValuePaise: deltaGrossSaleValuePaise,
      totalSellerBorneCostPaise: deltaSellerBorneCostPaise,
      netRealizationPaise: deltaNetRealizationPaise,
      netPerKgPaise: roundSignedRatio(
        deltaNetRealizationPaise,
        1,
        quantityKg,
      ),
      netPerQuintalPaise: roundSignedRatio(
        deltaNetRealizationPaise,
        100,
        quantityKg,
      ),
      netPerTonnePaise: roundSignedRatio(
        deltaNetRealizationPaise,
        1_000,
        quantityKg,
      ),
      rounding: SCENARIO_ROUNDING,
    },
    breakEven: {
      targetNetRealizationPaise,
      destinationPrice: breakEvenPrice,
      freightRate: breakEvenFreight,
    },
    assumptions: {
      registryVersion: assumptionRegistry.registryVersion,
      used: usedAssumptions,
      freight: {
        assumptionId: freightAssumption.id,
        version: freightAssumption.version,
        unit: "paise_per_tonne_km",
        registryValuePaisePerTonneKm: freightAssumption.value,
        appliedValuePaisePerTonneKm:
          request.overrides.freightPaisePerTonneKm ??
          freightAssumption.value,
        overridden:
          request.overrides.freightPaisePerTonneKm !== undefined,
      },
      storage:
        storageAssumption === null
          ? null
          : {
              assumptionId: storageAssumption.id,
              version: storageAssumption.version,
              unit: "paise_per_quintal_per_month",
              registryValue: storageAssumption.value,
              storageDays,
            },
      price: {
        observationId: baseline.price.observationId,
        date: baseline.price.date,
        grade: baseline.price.grade,
        field: baseline.price.field,
        unit: "paise_per_quintal",
        baselinePaisePerQuintal: baseline.price.paisePerQtl,
        appliedPaisePerQuintal: scenario.price.paisePerQtl,
        overridden:
          request.overrides.destinationPricePaisePerQtl !== undefined,
      },
    },
    provenance: {
      snapshot: snapshotProvenance(),
      marketLocations: locationProvenance(),
      assumptions: {
        registryVersion: assumptionRegistry.registryVersion,
        publishedAt: assumptionRegistry.publishedAt,
        currency: assumptionRegistry.currency,
      },
    },
  };

  const parsed = ScenarioResultSchema.parse(result);

  invariant(
    parsed.deltas.netRealizationPaise ===
      parsed.scenario.netRealizationPaise -
        parsed.baseline.netRealizationPaise,
    "Delta net realization must equal scenario minus baseline",
  );
  invariant(
    parsed.deltas.totalSellerBorneCostPaise ===
      parsed.scenario.totalSellerBorneCostPaise -
        parsed.baseline.totalSellerBorneCostPaise,
    "Delta seller-borne cost must equal scenario minus baseline",
  );
  invariant(
    parsed.deltas.grossSaleValuePaise ===
      parsed.scenario.grossSaleValuePaise -
        parsed.baseline.grossSaleValuePaise,
    "Delta gross sale value must equal scenario minus baseline",
  );
  invariant(
    parsed.deltas.netRealizationPaise ===
      parsed.deltas.grossSaleValuePaise -
        parsed.deltas.totalSellerBorneCostPaise,
    "Delta net realization must equal delta gross minus delta seller cost",
  );
  invariant(
    parsed.scenario.netRealizationPaise ===
      parsed.scenario.grossSaleValuePaise -
        parsed.scenario.totalSellerBorneCostPaise,
    "Scenario net realization must equal scenario gross minus seller cost",
  );
  invariant(
    parsed.deltas.netPerKgPaise ===
      roundSignedRatio(parsed.deltas.netRealizationPaise, 1, quantityKg),
    "Delta paise per kg is inconsistent",
  );
  invariant(
    parsed.deltas.netPerQuintalPaise ===
      roundSignedRatio(parsed.deltas.netRealizationPaise, 100, quantityKg),
    "Delta paise per quintal is inconsistent",
  );
  invariant(
    parsed.deltas.netPerTonnePaise ===
      roundSignedRatio(parsed.deltas.netRealizationPaise, 1_000, quantityKg),
    "Delta paise per tonne is inconsistent",
  );
  invariant(
    parsed.breakEven.targetNetRealizationPaise ===
      targetNetRealizationPaise,
    "Break-even target must match the requested target",
  );

  return parsed;
}
