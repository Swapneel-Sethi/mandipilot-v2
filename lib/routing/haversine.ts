export const HAVERSINE_EARTH_RADIUS_METRES = 6_371_008.8;

export type LatLon = {
  latitude: number;
  longitude: number;
};

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Computes rounded great-circle distance in metres between two WGS84 points.
 */
export function haversineMetres(origin: LatLon, destination: LatLon): number {
  const lat1 = toRadians(origin.latitude);
  const lat2 = toRadians(destination.latitude);
  const deltaLat = toRadians(destination.latitude - origin.latitude);
  const deltaLon = toRadians(destination.longitude - origin.longitude);

  const a =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2;
  const clamped = Math.min(1, Math.max(0, a));
  const centralAngle =
    2 * Math.atan2(Math.sqrt(clamped), Math.sqrt(1 - clamped));

  return Math.round(HAVERSINE_EARTH_RADIUS_METRES * centralAngle);
}
