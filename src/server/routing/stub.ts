import type { GeoPoint, RoutingProvider } from "./provider";

const EARTH_RADIUS_METERS = 6_371_000;
/** Roads are longer than the straight line; a fixed factor keeps the stub predictable. */
const ROAD_FACTOR = 1.3;

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

/** Great-circle (haversine) distance times ROAD_FACTOR, in whole metres. */
function estimateMeters(from: GeoPoint, to: GeoPoint): number {
  const latDelta = toRadians(to.lat - from.lat);
  const lngDelta = toRadians(to.lng - from.lng);
  const a =
    Math.sin(latDelta / 2) ** 2 +
    Math.cos(toRadians(from.lat)) * Math.cos(toRadians(to.lat)) * Math.sin(lngDelta / 2) ** 2;
  const straight = 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(a)));
  return Math.round(straight * ROAD_FACTOR);
}

/** Pure calculation: it never makes an outbound request. */
export function createStubRoutingProvider(): RoutingProvider {
  return {
    name: "stub",
    async distanceMeters(from, to) {
      return estimateMeters(from, to);
    },
    async route(points) {
      const legs = points.slice(1).map((to, index) => ({
        distanceMeters: estimateMeters(points[index] as GeoPoint, to),
      }));
      return { legs, totalMeters: legs.reduce((sum, leg) => sum + leg.distanceMeters, 0) };
    },
  };
}
