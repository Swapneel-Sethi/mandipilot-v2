import { createHash } from "node:crypto";

export const ROUTING_CACHE_VERSION = "1";

export const ROUTE_SOURCE_ROAD_NETWORK = "road_network" as const;
export const ROUTE_SOURCE_GREAT_CIRCLE_FALLBACK = "great_circle_fallback" as const;

export type RouteSource =
  | typeof ROUTE_SOURCE_ROAD_NETWORK
  | typeof ROUTE_SOURCE_GREAT_CIRCLE_FALLBACK;

export const ROUTE_PROFILE_DRIVING = "driving" as const;

export type RouteProfile = typeof ROUTE_PROFILE_DRIVING;

export interface RoutingCacheEntry {
  provider: string;
  profile: RouteProfile;
  originLat: number;
  originLon: number;
  destLat: number;
  destLon: number;
  distanceMetres: number;
  durationSeconds: number;
  retrievedAt: string;
  cacheKey: string;
}

export interface RoutingCache {
  get(
    provider: string,
    profile: RouteProfile,
    originLat: number,
    originLon: number,
    destLat: number,
    destLon: number,
  ): RoutingCacheEntry | null;
  set(entry: RoutingCacheEntry): void;
  has(
    provider: string,
    profile: RouteProfile,
    originLat: number,
    originLon: number,
    destLat: number,
    destLon: number,
  ): boolean;
}

function cacheKeyString(
  provider: string,
  profile: RouteProfile,
  originLat: number,
  originLon: number,
  destLat: number,
  destLon: number,
): string {
  const canonical = `${provider}|${profile}|${originLat.toFixed(6)}|${originLon.toFixed(6)}|${destLat.toFixed(6)}|${destLon.toFixed(6)}|${ROUTING_CACHE_VERSION}`;
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export function createRoutingCache(options: { ttlMs?: number } = {}): RoutingCache {
  const ttlMs = options.ttlMs ?? 24 * 60 * 60 * 1000; // 24 hours default
  const entries = new Map<string, RoutingCacheEntry & { storedAt: number }>();

  return {
    get(
      provider: string,
      profile: RouteProfile,
      originLat: number,
      originLon: number,
      destLat: number,
      destLon: number,
    ): RoutingCacheEntry | null {
      const key = cacheKeyString(provider, profile, originLat, originLon, destLat, destLon);
      const entry = entries.get(key);
      if (entry === undefined) {
        return null;
      }
      if (Date.now() - entry.storedAt > ttlMs) {
        entries.delete(key);
        return null;
      }
      return {
        provider: entry.provider,
        profile: entry.profile,
        originLat: entry.originLat,
        originLon: entry.originLon,
        destLat: entry.destLat,
        destLon: entry.destLon,
        distanceMetres: entry.distanceMetres,
        durationSeconds: entry.durationSeconds,
        retrievedAt: entry.retrievedAt,
        cacheKey: key,
      };
    },

    set(entry: RoutingCacheEntry): void {
      const key = cacheKeyString(
        entry.provider,
        entry.profile,
        entry.originLat,
        entry.originLon,
        entry.destLat,
        entry.destLon,
      );
      entries.set(key, { ...entry, storedAt: Date.now() });
    },

    has(
      provider: string,
      profile: RouteProfile,
      originLat: number,
      originLon: number,
      destLat: number,
      destLon: number,
    ): boolean {
      const key = cacheKeyString(provider, profile, originLat, originLon, destLat, destLon);
      const entry = entries.get(key);
      if (entry === undefined) {
        return false;
      }
      if (Date.now() - entry.storedAt > ttlMs) {
        entries.delete(key);
        return false;
      }
      return true;
    },
  };
}

export { cacheKeyString };
