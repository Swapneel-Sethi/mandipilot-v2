import { createHash } from "node:crypto";

export const OSRM_PROFILE_DRIVING = "driving" as const;
export type OsrmProfile = typeof OSRM_PROFILE_DRIVING;

export interface OsrmTableResponse {
  code: string;
  durations: number[][];
  distances: number[][];
  fallback?: boolean;
}

export interface OsrmClientConfig {
  baseUrl: string;
  profile: OsrmProfile;
  timeoutMs?: number;
}

function osrmCacheKey(
  baseUrl: string,
  profile: OsrmProfile,
  originLat: number,
  originLon: number,
  destLat: number,
  destLon: number,
): string {
  const canonical = `${baseUrl}|${profile}|${originLon.toFixed(6)},${originLat.toFixed(6)}|${destLon.toFixed(6)},${destLat.toFixed(6)}`;
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export function createOsrmClient(config: OsrmClientConfig) {
  const baseUrl = config.baseUrl.replace(/\/$/, "");
  const profile = config.profile;
  const timeoutMs = config.timeoutMs ?? 30_000;

  async function table(
    originLat: number,
    originLon: number,
    destLat: number,
    destLon: number,
  ): Promise<OsrmTableResponse> {
    const coords = `${originLon.toFixed(6)},${originLat.toFixed(6)};${destLon.toFixed(6)},${destLat.toFixed(6)}`;
    const url = `${baseUrl}/table/v1/${profile}/${coords}?annotations=duration,distance`;

    let response: Response;
    try {
      response = await fetch(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      return {
        code: "UnavailableError",
        durations: [],
        distances: [],
        fallback: true,
      };
    }

    if (!response.ok) {
      return {
        code: `HttpError:${response.status}`,
        durations: [],
        distances: [],
        fallback: true,
      };
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return {
        code: "JsonError",
        durations: [],
        distances: [],
        fallback: true,
      };
    }

    return payload as OsrmTableResponse;
  }

  return {
    baseUrl,
    profile,
    table,
    cacheKey: (
      originLat: number,
      originLon: number,
      destLat: number,
      destLon: number,
    ) => osrmCacheKey(baseUrl, profile, originLat, originLon, destLat, destLon),
  };
}
