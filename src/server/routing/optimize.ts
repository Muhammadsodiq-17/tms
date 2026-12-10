import { ApiError } from "@/server/http";
import { isValidPoint, type GeoPoint, type RoutingProvider } from "./provider";

export const MAX_STOPS = 25;

export interface Stop {
  id: string;
  point: GeoPoint;
}

export interface OptimizeInput {
  start: Stop;
  stops: readonly Stop[];
}

export interface OptimizedLeg {
  fromId: string;
  toId: string;
  distanceMeters: number;
}

export interface OptimizedRoute {
  /** Stop ids in visiting order, without the start. */
  order: string[];
  legs: OptimizedLeg[];
  totalMeters: number;
}

export interface OptimizeDeps {
  readonly provider: RoutingProvider;
  /** True when the company has the ROUTING add-on. */
  hasRouting(companyId: string): Promise<boolean>;
}

function assertInput({ start, stops }: OptimizeInput): void {
  if (stops.length === 0) throw new ApiError(400, "NO_STOPS");
  if (stops.length > MAX_STOPS) throw new ApiError(400, "TOO_MANY_STOPS", { max: MAX_STOPS });
  const all = [start, ...stops];
  if (new Set(all.map((stop) => stop.id)).size !== all.length) throw new ApiError(400, "DUPLICATE_STOP");
  if (!all.every((stop) => isValidPoint(stop.point))) throw new ApiError(400, "INVALID_POINT");
}

/**
 * Nearest neighbour: from the current point, always drive to the closest unvisited stop.
 * Equal distances keep the input order. The route does not return to the start.
 * This is a quick heuristic, not a guaranteed shortest route.
 */
export async function optimizeRoute(
  deps: OptimizeDeps,
  companyId: string,
  input: OptimizeInput,
): Promise<OptimizedRoute> {
  if (!(await deps.hasRouting(companyId))) {
    throw new ApiError(403, "ADDON_REQUIRED", { addOn: "ROUTING" });
  }
  assertInput(input);

  const remaining = [...input.stops];
  const visited: Stop[] = [];
  let current = input.start;
  while (remaining.length > 0) {
    const distances = await Promise.all(
      remaining.map((stop) => deps.provider.distanceMeters(current.point, stop.point)),
    );
    const nearest = distances.indexOf(Math.min(...distances));
    const [next] = remaining.splice(nearest, 1);
    if (next === undefined) throw new Error("routing provider returned an unusable distance");
    visited.push(next);
    current = next;
  }

  const measured = await deps.provider.route([input.start, ...visited].map((stop) => stop.point));
  let previous = input.start;
  const legs = visited.map((stop, index) => {
    const distanceMeters = measured.legs[index]?.distanceMeters;
    if (distanceMeters === undefined) throw new Error("routing provider returned too few legs");
    const leg = { fromId: previous.id, toId: stop.id, distanceMeters };
    previous = stop;
    return leg;
  });

  return { order: visited.map((stop) => stop.id), legs, totalMeters: measured.totalMeters };
}
