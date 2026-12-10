import { createStubRoutingProvider } from "./stub";

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface RouteLeg {
  /** Whole metres. */
  distanceMeters: number;
}

export interface RouteResult {
  /** One leg per consecutive pair of points. */
  legs: RouteLeg[];
  totalMeters: number;
}

export interface RoutingProvider {
  readonly name: "stub" | "live";
  distanceMeters(from: GeoPoint, to: GeoPoint): Promise<number>;
  route(points: readonly GeoPoint[]): Promise<RouteResult>;
}

export function isValidPoint(point: GeoPoint): boolean {
  return (
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lng) &&
    Math.abs(point.lat) <= 90 &&
    Math.abs(point.lng) <= 180
  );
}

/** `mode` is the ROUTING_PROVIDER env value. */
export function createRoutingProvider(mode: "stub" | "live"): RoutingProvider {
  if (mode === "live") {
    throw new Error("ROUTING_PROVIDER=live is not available: no provider documentation has been supplied");
  }
  return createStubRoutingProvider();
}
