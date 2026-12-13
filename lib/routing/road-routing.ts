import { createHash } from "node:crypto";
import { haversineMetres } from "./haversine.ts";
import {
  createOsrmClient,
  type OsrmClientConfig,
  OSRM_PROFILE_DRIVING,
} from "./osrm-client.ts";

export { OSRM_PROFILE_DRIVING };

import {
  type RoutingCache,
  type RouteSource,
  ROUTE_SOURCE_GREAT_CIRCLE_FALLBACK,
  ROUTE_SOURCE_ROAD_NETWORK,
} from "./routing-cache.ts";

export interface RoadRoutingResult {
  distanceMetres: number;
  durationSeconds: number | null;
  source: RouteSource;
  provider: string;
  cacheKey: string;
  retrievedAt: string;
  originLat: number;
  originLon: number;
  destLat: number;
  destLon: number;
  profile: string;
}

export interface RoadRoutingAdapterConfig {
  osrm: OsrmClientConfig;
  cache: RoutingCache;
  allowFallback: boolean;
  /**
   * Deterministic ISO timestamp attached to great-circle fallback results so
   * repeated evaluations over the same snapshot yield identical decision IDs.
   */
  fallbackRetrievedAt?: string;
}

const DEFAULT_FALLBACK_RETRIEVED_AT = "2026-12-11T14:44:38.907Z";

/**
 * Computes a deterministic Haversine great-circle fallback result without
 * invoking any external routing service.
 */
export function buildGreatCircleFallbackResult(
  originLat: number,
  originLon: number,
  destLat: number,
  destLon: number,
  retrievedAt: string = DEFAULT_FALLBACK_RETRIEVED_AT,
): RoadRoutingResult {
  const distanceMetres = haversineMetres(
    { latitude: originLat, longitude: originLon },
    { latitude: destLat, longitude: destLon },
  );
  const cacheKey = createHash("sha256")
    .update(
      `great_circle|${originLat.toFixed(6)},${originLon.toFixed(6)}|${destLat.toFixed(6)},${destLon.toFixed(6)}|${ROUTE_SOURCE_GREAT_CIRCLE_FALLBACK}`,
      "utf8",
    )
    .digest("hex");

  return {
    distanceMetres,
    durationSeconds: null,
    source: ROUTE_SOURCE_GREAT_CIRCLE_FALLBACK,
    provider: "haversine_fallback",
    cacheKey,
    retrievedAt,
    originLat,
    originLon,
    destLat,
    destLon,
    profile: "haversine",
  };
}

/**
 * Creates a road-distance adapter backed by OSRM table queries, an in-memory
 * cache, and an optional great-circle fallback when OSRM is unavailable.
 */
export function createRoadRoutingAdapter(
  config: RoadRoutingAdapterConfig,
): {
  routeDistance: (
    originLat: number,
    originLon: number,
    destLat: number,
    destLon: number,
  ) => Promise<RoadRoutingResult>;
} {
  const osrm = createOsrmClient(config.osrm);
  const cache = config.cache;
  const allowFallback = config.allowFallback ?? true;
  const fallbackRetrievedAt =
    config.fallbackRetrievedAt ?? DEFAULT_FALLBACK_RETRIEVED_AT;

  async function routeDistance(
    originLat: number,
    originLon: number,
    destLat: number,
    destLon: number,
  ): Promise<RoadRoutingResult> {
    const cached = cache.get(
      osrm.baseUrl,
      osrm.profile,
      originLat,
      originLon,
      destLat,
      destLon,
    );
    if (cached !== null) {
      return {
        distanceMetres: cached.distanceMetres,
        durationSeconds: cached.durationSeconds,
        source: ROUTE_SOURCE_ROAD_NETWORK,
        provider: cached.provider,
        cacheKey: cached.cacheKey,
        retrievedAt: cached.retrievedAt,
        originLat,
        originLon,
        destLat,
        destLon,
        profile: cached.profile,
      };
    }

    const osrmResult = await osrm.table(
      originLat,
      originLon,
      destLat,
      destLon,
    );

    const rawDuration = osrmResult.durations[0]?.[1];
    const rawDistance = osrmResult.distances[0]?.[1];

    if (
      osrmResult.code === "Ok" &&
      rawDuration !== null &&
      rawDuration !== undefined &&
      rawDistance !== null &&
      rawDistance !== undefined
    ) {
      const distanceMetres = Math.round(rawDistance);
      const durationSeconds = rawDuration;
      const cacheKey = osrm.cacheKey(
        originLat,
        originLon,
        destLat,
        destLon,
      );
      const retrievedAt = new Date().toISOString();

      cache.set({
        provider: osrm.baseUrl,
        profile: osrm.profile,
        originLat,
        originLon,
        destLat,
        destLon,
        distanceMetres,
        durationSeconds,
        retrievedAt,
        cacheKey,
      });

      return {
        distanceMetres,
        durationSeconds,
        source: ROUTE_SOURCE_ROAD_NETWORK,
        provider: osrm.baseUrl,
        cacheKey,
        retrievedAt,
        originLat,
        originLon,
        destLat,
        destLon,
        profile: osrm.profile,
      };
    }

    if (allowFallback) {
      return buildGreatCircleFallbackResult(
        originLat,
        originLon,
        destLat,
        destLon,
        fallbackRetrievedAt,
      );
    }

    throw new Error(
      `Road routing unavailable for ${originLat},${originLon} to ${destLat},${destLon}: ${osrmResult.code}`,
    );
  }

  return {
    routeDistance,
  };
}
