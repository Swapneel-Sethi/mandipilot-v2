import { z } from "zod";
import assumptionsJson from "../../data/assumptions.json" with {
  type: "json",
};

export const ASSUMPTION_SCHEMA_VERSION = "1.0.0" as const;
export const ASSUMPTION_REGISTRY_VERSION = "1.4.0" as const;
export const V13_ASSUMPTION_PROVENANCE = { registryVersion: "1.3.0", publishedAt: "2026-12-15T00:00:00Z", currency: "INR" } as const;
// Historical decisions retain the metadata of the cost model that produced them.
export const LEGACY_ASSUMPTION_PROVENANCE = { registryVersion: "1.0.0", publishedAt: "2026-12-11T00:00:00Z", currency: "INR" } as const;
export const V12_ASSUMPTION_PROVENANCE = { registryVersion: "1.2.0", publishedAt: "2026-12-15T00:00:00Z", currency: "INR" } as const;
export const V11_ASSUMPTION_PROVENANCE = { registryVersion: "1.1.0", publishedAt: "2026-12-15T00:00:00Z", currency: "INR" } as const;

const nonEmptyString = z
  .string()
  .min(1)
  .max(1000)
  .refine((value) => value.trim() === value, {
    error: "Must not have leading or trailing whitespace",
  });

const assumptionId = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    error: "Must be lower-case kebab-case",
  });

const semver = z.string().regex(/^\d+\.\d+\.\d+$/, {
  error: "Must be a semantic version such as 1.0.0",
});

export const ASSUMPTION_UNITS = [
  "basis_points",
  "paise_per_quintal",
  "paise_per_quintal_per_month",
  "paise_per_tonne_km",
] as const;

export const ASSUMPTION_BASES = [
  "sale_value",
  "quantity_per_year",
  "quantity_per_month",
  "quantity_per_harvest",
] as const;

export const ASSUMPTION_CATEGORIES = [
  "freight",
  "statutory_fee",
  "commission",
  "labour",
  "storage",
  "loss",
  "other",
] as const;

export const COST_BEARERS = [
  "farmer_seller",
  "buyer_trader",
  "not_applicable",
] as const;

export const FARMER_NET_EFFECTS = [
  "deduct",
  "no_deduction",
  "not_applicable",
] as const;

export const EVIDENCE_KINDS = [
  "statutory",
  "official_market_schedule",
  "official_benchmark",
  "model_assumption",
] as const;

export const ASSUMPTION_SCOPE_TYPES = [
  "market_specific",
  "commodity_specific",
  "statewide_statutory",
  "statewide_guidance",
  "official_benchmark",
  "model_assumption",
  "unresolved",
] as const;

export type AssumptionScopeType = (typeof ASSUMPTION_SCOPE_TYPES)[number];

const unitSchema = z.enum(ASSUMPTION_UNITS);
const basisSchema = z.enum(ASSUMPTION_BASES);
const scopeTypeSchema = z.enum(ASSUMPTION_SCOPE_TYPES);

export const AssumptionRangeSchema = z
  .strictObject({
    min: z.int().nonnegative(),
    max: z.int().nonnegative(),
    note: nonEmptyString,
  })
  .refine((range) => range.min <= range.max, {
    error: "Range minimum must not exceed maximum",
    path: ["min"],
  });

export const EconomicAssumptionSchema = z
  .strictObject({
    id: assumptionId,
    category: z.enum(ASSUMPTION_CATEGORIES),
    scopeType: scopeTypeSchema,
    label: nonEmptyString,
    value: z.int().nonnegative(),
    unit: unitSchema,
    basis: basisSchema.optional(),
    range: AssumptionRangeSchema.optional(),
    costBearer: z.enum(COST_BEARERS),
    farmerNetEffect: z.enum(FARMER_NET_EFFECTS),
    evidenceKind: z.enum(EVIDENCE_KINDS),
    sourceUrl: z.httpUrl(),
    sourceTitle: nonEmptyString,
    sourceNote: nonEmptyString,
    limitations: nonEmptyString,
    jurisdiction: nonEmptyString,
    appliesTo: nonEmptyString,
    legalReference: nonEmptyString.optional(),
    defaultIncluded: z.boolean(),
    version: semver,
    effectiveDate: z.iso.date(),
    effectiveDateNote: nonEmptyString.optional(),
    sourceRetrievedAt: z.iso.datetime({ offset: true }),
  })
  .superRefine((assumption, ctx) => {
    const isPercentage = assumption.unit === "basis_points";

    if (isPercentage && assumption.basis === undefined) {
      ctx.addIssue({
        code: "custom",
        input: assumption.basis,
        message: "Basis-point assumptions require a basis",
        path: ["basis"],
      });
    }

    if (!isPercentage && assumption.basis !== undefined) {
      ctx.addIssue({
        code: "custom",
        input: assumption.basis,
        message: "Only basis-point assumptions may declare a basis",
        path: ["basis"],
      });
    }

    if (isPercentage && assumption.value > 10_000) {
      ctx.addIssue({
        code: "custom",
        input: assumption.value,
        message: "Basis points must not exceed 10000 (100 percent)",
        path: ["value"],
      });
    }

    if (assumption.range !== undefined) {
      if (
        assumption.value < assumption.range.min ||
        assumption.value > assumption.range.max
      ) {
        ctx.addIssue({
          code: "custom",
          input: assumption.value,
          message: "Value must fall within the declared range",
          path: ["value"],
        });
      }

      if (isPercentage && assumption.range.max > 10_000) {
        ctx.addIssue({
          code: "custom",
          input: assumption.range.max,
          message: "Basis-point range must not exceed 10000 (100 percent)",
          path: ["range", "max"],
        });
      }
    }

    if (
      assumption.costBearer === "buyer_trader" &&
      assumption.farmerNetEffect !== "no_deduction"
    ) {
      ctx.addIssue({
        code: "custom",
        input: assumption.farmerNetEffect,
        message: "Buyer-borne costs must not be deducted from farmer net realization",
        path: ["farmerNetEffect"],
      });
    }

    if (
      assumption.costBearer !== "farmer_seller" &&
      assumption.farmerNetEffect === "deduct"
    ) {
      ctx.addIssue({
        code: "custom",
        input: assumption.farmerNetEffect,
        message: "Only farmer-borne costs may be deducted from farmer net realization",
        path: ["farmerNetEffect"],
      });
    }

    if (
      assumption.evidenceKind === "statutory" &&
      assumption.legalReference === undefined
    ) {
      ctx.addIssue({
        code: "custom",
        input: assumption.legalReference,
        message: "Statutory assumptions require a legal reference",
        path: ["legalReference"],
      });
    }
  });

export const AssumptionRegistrySchema = z
  .strictObject({
    schemaVersion: z.literal(ASSUMPTION_SCHEMA_VERSION),
    registryVersion: semver,
    publishedAt: z.iso.datetime({ offset: true }),
    currency: z.literal("INR"),
    valueConvention: z.strictObject({
      money: z.literal("integer_paise"),
      percentage: z.literal("integer_basis_points"),
      note: nonEmptyString,
    }),
    assumptions: z.array(EconomicAssumptionSchema).min(1),
  })
  .superRefine((registry, ctx) => {
    const ids = new Set<string>();

    registry.assumptions.forEach((assumption, index) => {
      if (ids.has(assumption.id)) {
        ctx.addIssue({
          code: "custom",
          input: assumption.id,
          message: `Duplicate assumption id: ${assumption.id}`,
          path: ["assumptions", index, "id"],
        });
      }
      ids.add(assumption.id);
    });
  });

export type EconomicAssumption = z.infer<typeof EconomicAssumptionSchema>;
export type AssumptionRegistry = z.infer<typeof AssumptionRegistrySchema>;

export function parseAssumptionRegistry(input: unknown): AssumptionRegistry {
  return AssumptionRegistrySchema.parse(input);
}

export const assumptionRegistry = parseAssumptionRegistry(assumptionsJson);

export function getAssumption(id: string): EconomicAssumption {
  const assumption = assumptionRegistry.assumptions.find(
    (candidate) => candidate.id === id,
  );

  if (assumption === undefined) {
    throw new Error(`Unknown economic assumption: ${id}`);
  }

  return assumption;
}
