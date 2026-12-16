import { z } from "zod";
import marketLocationsJson from "../../data/market-locations.json" with {
  type: "json",
};
import originLocationsJson from "../../data/origin-locations.json" with {
  type: "json",
};
import {
  type MarketLocation,
  parseMarketLocationRegistry,
  reportedMarketCoordinatePrecision,
} from "./market-locations.ts";
import { LOCATION_GENERATED_AT } from "./supplemental-market-locations.ts";
import { correctedMarketLocation } from "./market-location-corrections.ts";
import {
  normalizeOriginQuery,
  parseOriginLocationRegistry,
} from "./origin-locations.ts";

/**
 * Deterministic geographic origin resolution.
 *
 * A seller's origin is a geographic location. It does not have to be a market,
 * and it never has to carry a price observation for the requested commodity.
 * This module resolves a place name to coordinates from two committed,
 * provenance-bearing caches:
 *
 *   1. the validated market location registry, when the seller named a market
 *      that already has validated coordinates;
 *   2. the Maharashtra origin locality registry, for cities, towns, and
 *      district headquarters that are not priced markets.
 *
 * Matching is exact after normalization. Nothing here fuzzy matches, scores
 * confidence, or guesses: a near miss returns ORIGIN_UNAVAILABLE, because
 * inventing a location would corrupt every downstream number.
 */

export const ORIGIN_UNAVAILABLE_CODE = "ORIGIN_UNAVAILABLE" as const;

export const ORIGIN_COORDINATE_PRECISION_VALUES = [
  "market_premise",
  "marketplace",
  "town_centroid",
  "place_centroid",
  "administrative_centroid",
] as const;

const nonEmptyString = z
  .string()
  .min(1)
  .max(1_000)
  .refine((value) => value.trim() === value, {
    error: "Must not have leading or trailing whitespace",
  });

export const ResolvedOriginSchema = z.strictObject({
  /**
   * Distinguishes a geographic origin from a market origin inside a route
   * result. A geographic origin has no market identity, so a consumer can
   * never mistake the seller's town for a destination market.
   */
  originKind: z.literal("geographic"),
  resolvedLabel: nonEmptyString,
  canonicalQuery: nonEmptyString,
  district: nonEmptyString,
  state: nonEmptyString,
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  coordinatePrecision: z.enum(ORIGIN_COORDINATE_PRECISION_VALUES),
  source: z.literal("openstreetmap_nominatim"),
  sourceUrl: z.httpUrl(),
  capturedAt: z.iso.datetime({ offset: true }),
  resolutionMethod: z.enum(["market_registry", "locality_registry"]),
  geocodingQuery: nonEmptyString,
  displayName: nonEmptyString,
  warnings: z.array(nonEmptyString),
  /**
   * Present only when the origin was resolved from a validated market. It is
   * provenance for the coordinate, not a claim that the seller's origin is a
   * priced market for this commodity.
   */
  matchedMarketId: z.string().min(1).optional(),
});

export type ResolvedOrigin = z.infer<typeof ResolvedOriginSchema>;

export const OriginResolutionResultSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("resolved"),
    origin: ResolvedOriginSchema,
  }),
  z.strictObject({
    status: z.literal("unavailable"),
    code: z.literal(ORIGIN_UNAVAILABLE_CODE),
    canonicalQuery: nonEmptyString,
    message: nonEmptyString,
    suggestions: z.array(nonEmptyString),
  }),
]);

export type OriginResolutionResult = z.infer<
  typeof OriginResolutionResultSchema
>;

export const originLocationRegistry = parseOriginLocationRegistry(
  originLocationsJson,
);
export const marketLocationRegistry = parseMarketLocationRegistry(
  marketLocationsJson,
);

type OriginIndexes = {
  marketByName: Map<string, MarketLocation[]>;
  localityByName: Map<string, ResolvedOrigin>;
};

function buildOriginIndexes(
  marketLocations: readonly MarketLocation[],
  localities: typeof originLocationRegistry.locations,
): OriginIndexes {
  const marketByName = new Map<string, MarketLocation[]>();
  for (const location of marketLocations) {
    if (location.state.trim().toLowerCase() !== "maharashtra") continue;
    const key = normalizeOriginQuery(location.canonicalMarketName);
    if (key.length === 0) {
      continue;
    }
    const bucket = marketByName.get(key);
    if (bucket === undefined) {
      marketByName.set(key, [location]);
    } else {
      bucket.push(location);
    }
  }

  const localityByName = new Map<string, ResolvedOrigin>();
  for (const locality of localities) {
    if (locality.state.trim().toLowerCase() !== "maharashtra") continue;
    const resolved: ResolvedOrigin = {
      originKind: "geographic",
      resolvedLabel: locality.label,
      canonicalQuery: normalizeOriginQuery(locality.label),
      district: locality.district,
      state: locality.state,
      latitude: locality.latitude,
      longitude: locality.longitude,
      coordinatePrecision: locality.coordinatePrecision,
      source: locality.source,
      sourceUrl: locality.sourceUrl,
      capturedAt: locality.capturedAt,
      resolutionMethod: "locality_registry",
      geocodingQuery: locality.geocodingQuery,
      displayName: locality.displayName,
      warnings: [],
    };

    for (const alias of locality.aliases) {
      const key = normalizeOriginQuery(alias);
      if (key.length === 0 || localityByName.has(key)) {
        continue;
      }
      localityByName.set(key, resolved);
    }
  }

  return { marketByName, localityByName };
}

const defaultIndexes = buildOriginIndexes(
  marketLocationRegistry.locations,
  originLocationRegistry.locations,
);

/**
 * The query forms tried, in order. A full query is tried first, then its first
 * comma separated segment, so "Malegaon, Nashik" resolves to Malegaon while
 * "Malegaon" resolves identically. This is a fixed, documented rule rather
 * than a similarity search.
 */
function candidateKeys(query: string): string[] {
  const keys: string[] = [];
  const full = normalizeOriginQuery(query);
  if (full.length > 0) {
    keys.push(full);
  }
  const head = normalizeOriginQuery(query.split(",")[0] ?? "");
  if (head.length > 0 && head !== full) {
    keys.push(head);
  }
  return keys;
}

function suggestionsFor(query: string): string[] {
  const key = normalizeOriginQuery(query);
  if (key.length === 0) {
    return [];
  }
  const labels = originLocationRegistry.locations
    .filter((location) => location.state.trim().toLowerCase() === "maharashtra")
    .map((location) => location.label)
    .filter((label) => normalizeOriginQuery(label).startsWith(key))
    .sort();

  return labels.slice(0, 5);
}

export type ResolveOriginOptions = {
  /**
   * Validated market locations to prefer. Defaults to the committed registry.
   * A caller holding a newer snapshot can pass the matching location set, so
   * origin resolution follows the same snapshot the economics use.
   */
  marketLocations?: readonly MarketLocation[];
  localities?: typeof originLocationRegistry.locations;
  /** Preserve the label used by a historical decision's registry generation. */
  locationGeneration?: string;
};

export function resolveOriginLocation(
  locationQuery: string,
  options: ResolveOriginOptions = {},
): OriginResolutionResult {
  const trimmed = locationQuery.trim();
  const canonicalQuery = normalizeOriginQuery(trimmed);

  if (canonicalQuery.length === 0) {
    return {
      status: "unavailable",
      code: ORIGIN_UNAVAILABLE_CODE,
      canonicalQuery: "unknown",
      message:
        "No geographic origin was supplied. Provide the town, city, or market the produce is leaving from.",
      suggestions: [],
    };
  }

  const indexes =
    options.marketLocations === undefined && options.localities === undefined
      ? defaultIndexes
      : buildOriginIndexes(
          options.marketLocations ?? marketLocationRegistry.locations,
          options.localities ?? originLocationRegistry.locations,
        );

  for (const key of candidateKeys(trimmed)) {
    const markets = indexes.marketByName.get(key);
    if (markets !== undefined) {
      // A validated market coordinate is preferred, but only when it is
      // unambiguous. Two markets that normalize to the same name must not be
      // silently collapsed into one origin.
      const [first] = markets;
      if (markets.length === 1 && first !== undefined) {
        const location = correctedMarketLocation(first, options.locationGeneration ?? LOCATION_GENERATED_AT);
        const precision = reportedMarketCoordinatePrecision(location, options.locationGeneration ?? LOCATION_GENERATED_AT);
        return {
          status: "resolved",
          origin: {
            originKind: "geographic",
            resolvedLabel: location.canonicalMarketName,
            canonicalQuery: key,
            district: location.district,
            state: location.state,
            latitude: location.latitude,
            longitude: location.longitude,
            coordinatePrecision: precision === "administrative_area_centroid" ? "administrative_centroid" : precision,
            source: location.source,
            sourceUrl: location.sourceUrl,
            capturedAt: location.capturedAt,
            resolutionMethod: "market_registry",
            geocodingQuery: location.geocodingQuery,
            displayName: location.displayName,
            warnings: [
              "Origin coordinates come from the validated market location registry for the named market.",
            ],
            matchedMarketId: first.marketId,
          },
        };
      }
    }

    const locality = indexes.localityByName.get(key);
    if (locality !== undefined) {
      return {
        status: "resolved",
        origin: { ...locality, canonicalQuery: key },
      };
    }
  }

  return {
    status: "unavailable",
    code: ORIGIN_UNAVAILABLE_CODE,
    canonicalQuery,
    message: `The origin location "${trimmed}" could not be resolved to validated coordinates.`,
    suggestions: suggestionsFor(trimmed),
  };
}

export function listOriginLocalityLabels(): string[] {
  return originLocationRegistry.locations
    .map((location) => location.label)
    .sort();
}
