import { z } from "zod";

export const MARKET_LOCATION_SCHEMA_VERSION = "1.0.0" as const;

// The original registry remains an accepted historical provenance version.
// Its entries must remain unchanged and a decision may not cite a coordinate
// captured after the registry version it claims to use.
export const HISTORICAL_LOCATION_GENERATED_AT = [
  "2026-12-11T15:33:40.384Z",
  "2026-12-15T22:13:36.742Z",
  "2026-12-15T22:29:39.112Z",
  "2026-12-16T07:37:15.910Z",
  "2026-12-16T07:49:42.868Z",
] as const;
export function supportedLocationGeneration(value: string, current: string): boolean {
  return value === current || HISTORICAL_LOCATION_GENERATED_AT.some(item => item === value);
}

export const MARKET_LOCATION_SOURCES = [
  "openstreetmap_nominatim",
] as const;

export const DISTANCE_METHODS = [
  "haversine_market_premise",
  "haversine_marketplace",
  "haversine_town_centroid",
] as const;

export const COORDINATE_PRECISIONS = [
  "market_premise",
  "marketplace",
  "town_centroid",
] as const;

// Older immutable registry records incorrectly used town_centroid for Nominatim
// administrative-boundary results. Preserve their original serialized form for
// historical decisions, but report the coarser type in newly generated routes.
export const ADMINISTRATIVE_PRECISION_GENERATION = "2026-12-16T07:37:15.910Z";
export function reportedMarketCoordinatePrecision(
  location: { coordinatePrecision: (typeof COORDINATE_PRECISIONS)[number]; matchReason: string },
  generation: string,
): (typeof COORDINATE_PRECISIONS)[number] | "administrative_area_centroid" {
  return Date.parse(generation) >= Date.parse(ADMINISTRATIVE_PRECISION_GENERATION) &&
    location.coordinatePrecision === "town_centroid" &&
    location.matchReason.includes("Nominatim boundary/administrative result")
    ? "administrative_area_centroid"
    : location.coordinatePrecision;
}

export const UNRESOLVED_REASONS = [
  "outside_priority_scope",
  "no_defensible_coordinate_match",
] as const;

const nonEmptyString = z
  .string()
  .min(1)
  .max(1000)
  .refine((value) => value.trim() === value, {
    error: "Must not have leading or trailing whitespace",
  });

const count = z.int().nonnegative();

const countRecord = z.record(z.string(), count);

export const MarketLocationSchema = z
  .strictObject({
    marketId: nonEmptyString,
    canonicalMarketName: nonEmptyString,
    district: nonEmptyString,
    state: nonEmptyString,
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    source: z.enum(MARKET_LOCATION_SOURCES),
    sourceUrl: z.httpUrl(),
    capturedAt: z.iso.datetime({ offset: true }),
    distanceMethod: z.enum(DISTANCE_METHODS),
    coordinatePrecision: z.enum(COORDINATE_PRECISIONS),
    osmType: z.enum(["node", "way", "relation"]),
    osmId: z.int().positive(),
    displayName: nonEmptyString,
    geocodingQuery: nonEmptyString,
    matchReason: nonEmptyString,
  })
  .superRefine((location, ctx) => {
    const expectedDistanceMethod =
      location.coordinatePrecision === "market_premise"
        ? "haversine_market_premise"
        : location.coordinatePrecision === "marketplace"
          ? "haversine_marketplace"
          : "haversine_town_centroid";

    if (location.distanceMethod !== expectedDistanceMethod) {
      ctx.addIssue({
        code: "custom",
        input: location.distanceMethod,
        message: `Coordinate precision ${location.coordinatePrecision} requires ${expectedDistanceMethod}`,
        path: ["distanceMethod"],
      });
    }

    const expectedSourceUrl = `https://www.openstreetmap.org/${location.osmType}/${location.osmId}`;
    if (location.sourceUrl !== expectedSourceUrl) {
      ctx.addIssue({
        code: "custom",
        input: location.sourceUrl,
        message: `Source URL must be ${expectedSourceUrl}`,
        path: ["sourceUrl"],
      });
    }
  });

export const UnresolvedMarketSchema = z.strictObject({
  marketId: nonEmptyString,
  canonicalMarketName: nonEmptyString,
  district: nonEmptyString,
  state: nonEmptyString,
  reason: z.enum(UNRESOLVED_REASONS),
});

export const MarketLocationSourceMetadataSchema = z.strictObject({
  id: z.literal("openstreetmap_nominatim"),
  publisher: z.literal("OpenStreetMap contributors"),
  geocoder: z.literal("Nominatim"),
  license: z.literal("Open Database License (ODbL) 1.0"),
  licenseUrl: z.httpUrl(),
  copyrightUrl: z.httpUrl(),
  policyUrl: z.httpUrl(),
  userAgent: nonEmptyString,
  referer: z.httpUrl(),
  requestIntervalMs: z.int().min(1000),
  runtimeGeocoding: z.literal(false),
  note: nonEmptyString,
});

export const MarketLocationCoverageSchema = z
  .strictObject({
    scope: nonEmptyString,
    snapshotMarketCount: z.int().positive(),
    resolvedMarketCount: count,
    unresolvedMarketCount: count,
    resolvedBySource: countRecord,
    resolvedByPrecision: countRecord,
    unresolvedByReason: countRecord,
    unresolvedMarkets: z.array(UnresolvedMarketSchema),
  })
  .superRefine((coverage, ctx) => {
    if (
      coverage.resolvedMarketCount + coverage.unresolvedMarketCount !==
      coverage.snapshotMarketCount
    ) {
      ctx.addIssue({
        code: "custom",
        input: coverage,
        message:
          "Resolved and unresolved counts must add up to the snapshot market count",
        path: ["snapshotMarketCount"],
      });
    }

    if (coverage.unresolvedMarkets.length !== coverage.unresolvedMarketCount) {
      ctx.addIssue({
        code: "custom",
        input: coverage.unresolvedMarkets.length,
        message:
          "Unresolved market list length must match unresolvedMarketCount",
        path: ["unresolvedMarkets"],
      });
    }

    const unresolvedIds = new Set<string>();
    coverage.unresolvedMarkets.forEach((market, index) => {
      if (unresolvedIds.has(market.marketId)) {
        ctx.addIssue({
          code: "custom",
          input: market.marketId,
          message: `Duplicate unresolved market id: ${market.marketId}`,
          path: ["unresolvedMarkets", index, "marketId"],
        });
      }
      unresolvedIds.add(market.marketId);
    });

    const sourceCount = Object.values(coverage.resolvedBySource).reduce(
      (total, value) => total + value,
      0,
    );
    if (sourceCount !== coverage.resolvedMarketCount) {
      ctx.addIssue({
        code: "custom",
        input: coverage.resolvedBySource,
        message: "Resolved-by-source counts must add up to resolvedMarketCount",
        path: ["resolvedBySource"],
      });
    }

    const precisionCount = Object.values(
      coverage.resolvedByPrecision,
    ).reduce((total, value) => total + value, 0);
    if (precisionCount !== coverage.resolvedMarketCount) {
      ctx.addIssue({
        code: "custom",
        input: coverage.resolvedByPrecision,
        message:
          "Resolved-by-precision counts must add up to resolvedMarketCount",
        path: ["resolvedByPrecision"],
      });
    }

    const reasonCount = Object.values(coverage.unresolvedByReason).reduce(
      (total, value) => total + value,
      0,
    );
    if (reasonCount !== coverage.unresolvedMarketCount) {
      ctx.addIssue({
        code: "custom",
        input: coverage.unresolvedByReason,
        message:
          "Unresolved-by-reason counts must add up to unresolvedMarketCount",
        path: ["unresolvedByReason"],
      });
    }
  });

export const MarketLocationRegistrySchema = z
  .strictObject({
    schemaVersion: z.literal(MARKET_LOCATION_SCHEMA_VERSION),
    generatedAt: z.iso.datetime({ offset: true }),
    sourceMetadata: MarketLocationSourceMetadataSchema,
    coverage: MarketLocationCoverageSchema,
    locations: z.array(MarketLocationSchema),
  })
  .superRefine((registry, ctx) => {
    if (registry.locations.length !== registry.coverage.resolvedMarketCount) {
      ctx.addIssue({
        code: "custom",
        input: registry.locations.length,
        message: "Location count must match coverage.resolvedMarketCount",
        path: ["locations"],
      });
    }

    const locationIds = new Set<string>();
    registry.locations.forEach((location, index) => {
      if (locationIds.has(location.marketId)) {
        ctx.addIssue({
          code: "custom",
          input: location.marketId,
          message: `Duplicate market id: ${location.marketId}`,
          path: ["locations", index, "marketId"],
        });
      }
      locationIds.add(location.marketId);
      if (
        registry.coverage.unresolvedMarkets.some(
          (market) => market.marketId === location.marketId,
        )
      ) {
        ctx.addIssue({
          code: "custom",
          input: location.marketId,
          message: `Market cannot be both resolved and unresolved: ${location.marketId}`,
          path: ["locations", index, "marketId"],
        });
      }
    });
  });

export type MarketLocation = z.infer<typeof MarketLocationSchema>;
export type UnresolvedMarket = z.infer<typeof UnresolvedMarketSchema>;
export type MarketLocationRegistry = z.infer<
  typeof MarketLocationRegistrySchema
>;

export function parseMarketLocationRegistry(
  input: unknown,
): MarketLocationRegistry {
  return MarketLocationRegistrySchema.parse(input);
}
