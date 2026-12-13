import { z } from "zod";

/**
 * Schema for the origin locality registry.
 *
 * A seller's origin is a geographic location, not a market. The market
 * location registry only covers markets that appear in the price snapshot, so
 * a city, town, or district headquarters that is not itself a priced market
 * cannot be resolved from it. This registry supplies that missing geographic
 * layer.
 *
 * Every coordinate here carries explicit OpenStreetMap provenance, exactly
 * like the market location registry. Runtime geocoding stays disabled, so
 * origin resolution is a deterministic lookup over committed data.
 */

export const ORIGIN_LOCATION_SCHEMA_VERSION = "1.0.0" as const;

export const ORIGIN_LOCATION_SOURCES = ["openstreetmap_nominatim"] as const;

export const ORIGIN_PLACE_TYPES = [
  "city",
  "town",
  "village",
  "hamlet",
  "municipality",
  "suburb",
  "administrative",
] as const;

/**
 * How precisely a cached origin coordinate locates the seller. A place node
 * marks the locality itself; an administrative boundary marks the centroid of
 * the municipal or district boundary. Neither is a market premise, and neither
 * is ever presented as a market coordinate.
 */
export const ORIGIN_COORDINATE_PRECISIONS = [
  "place_centroid",
  "administrative_centroid",
] as const;

export const ORIGIN_RESOLUTION_METHODS = [
  "market_registry",
  "locality_registry",
] as const;

const nonEmptyString = z
  .string()
  .min(1)
  .max(1_000)
  .refine((value) => value.trim() === value, {
    error: "Must not have leading or trailing whitespace",
  });

export const OriginLocationSchema = z
  .strictObject({
    id: nonEmptyString,
    label: nonEmptyString,
    aliases: z.array(nonEmptyString).min(1),
    district: nonEmptyString,
    state: nonEmptyString,
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    source: z.enum(ORIGIN_LOCATION_SOURCES),
    sourceUrl: z.httpUrl(),
    capturedAt: z.iso.datetime({ offset: true }),
    geocodingQuery: nonEmptyString,
    displayName: nonEmptyString,
    osmType: z.enum(["node", "way", "relation"]),
    osmId: z.int().positive(),
    placeType: z.enum(ORIGIN_PLACE_TYPES),
    coordinatePrecision: z.enum(ORIGIN_COORDINATE_PRECISIONS),
  })
  .superRefine((location, ctx) => {
    const expectedSourceUrl = `https://www.openstreetmap.org/${location.osmType}/${location.osmId}`;
    if (location.sourceUrl !== expectedSourceUrl) {
      ctx.addIssue({
        code: "custom",
        input: location.sourceUrl,
        message: `Source URL must be ${expectedSourceUrl}`,
        path: ["sourceUrl"],
      });
    }

    if (!location.aliases.includes(location.label)) {
      ctx.addIssue({
        code: "custom",
        input: location.aliases,
        message: "Aliases must include the canonical label",
        path: ["aliases"],
      });
    }

    const expectedPrecision =
      location.placeType === "administrative"
        ? "administrative_centroid"
        : "place_centroid";
    if (location.coordinatePrecision !== expectedPrecision) {
      ctx.addIssue({
        code: "custom",
        input: location.coordinatePrecision,
        message: `Place type ${location.placeType} requires ${expectedPrecision}`,
        path: ["coordinatePrecision"],
      });
    }
  });export const OriginLocationSourceMetadataSchema = z.strictObject({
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

export const OriginLocationRegistrySchema = z
  .strictObject({
    schemaVersion: z.literal(ORIGIN_LOCATION_SCHEMA_VERSION),
    generatedAt: z.iso.datetime({ offset: true }),
    sourceMetadata: OriginLocationSourceMetadataSchema,
    locations: z.array(OriginLocationSchema),
  })
  .superRefine((registry, ctx) => {
    const ids = new Set<string>();
    const labels = new Set<string>();

    registry.locations.forEach((location, index) => {
      if (ids.has(location.id)) {
        ctx.addIssue({
          code: "custom",
          input: location.id,
          message: `Duplicate origin location id: ${location.id}`,
          path: ["locations", index, "id"],
        });
      }
      ids.add(location.id);

      for (const alias of location.aliases) {
        const key = `${location.state}\u0000${alias.toLowerCase()}`;
        if (labels.has(key)) {
          ctx.addIssue({
            code: "custom",
            input: alias,
            message: `Ambiguous origin alias within ${location.state}: ${alias}`,
            path: ["locations", index, "aliases"],
          });
        }
        labels.add(key);
      }
    });
  });

export type OriginLocation = z.infer<typeof OriginLocationSchema>;
export type OriginLocationRegistry = z.infer<
  typeof OriginLocationRegistrySchema
>;

export function parseOriginLocationRegistry(
  input: unknown,
): OriginLocationRegistry {
  return OriginLocationRegistrySchema.parse(input);
}

/**
 * Normalizes free text for deterministic exact matching. Only case, spacing,
 * punctuation, and common "APMC"/"market" decorations are removed. No fuzzy
 * matching is performed, because a near miss must fail rather than resolve to
 * a location the seller did not name.
 */
export function normalizeOriginQuery(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\bapmc\b/g, " ")
    .replace(/\bmkt\b/g, " ")
    .replace(/\bmarket\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
