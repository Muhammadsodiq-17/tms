import type { OrderStatus } from "@prisma/client";
import type { DriverRecord, Page, VehicleRecord } from "@/server/domain/ports";
import type { Conflict, OrdersDeps, TimeWindow, TripRecord } from "./ports";

export type { TimeWindow } from "./ports";

/** Statuses in which a trip holds its vehicle and driver. */
export const OCCUPYING_STATUSES: readonly OrderStatus[] = ["ASSIGNED", "LOADING", "IN_TRANSIT"];
export const ONGOING_STATUSES: readonly OrderStatus[] = ["LOADING", "IN_TRANSIT"];

/** A loading or running trip that has passed its planned delivery still holds its resources until now. */
export function occupiedInterval(
  trip: Pick<TripRecord, "status" | "plannedPickupAt" | "plannedDeliveryAt">,
  now: Date,
): TimeWindow {
  const overrun = ONGOING_STATUSES.includes(trip.status) && now.getTime() > trip.plannedDeliveryAt.getTime();
  // One millisecond past now, so a trip that is still running holds its resources at this very instant.
  return { start: trip.plannedPickupAt, end: overrun ? new Date(now.getTime() + 1) : trip.plannedDeliveryAt };
}
const isPoint = (window: TimeWindow): boolean => window.start.getTime() === window.end.getTime();
const containsPoint = (window: TimeWindow, point: Date): boolean =>
  window.start.getTime() <= point.getTime() && point.getTime() < window.end.getTime();

/** Half-open intervals: back-to-back trips do not overlap. A zero-length window is a point in time ("now"). */
export function windowsOverlap(a: TimeWindow, b: TimeWindow): boolean {
  if (isPoint(b)) return containsPoint(a, b.start);
  if (isPoint(a)) return containsPoint(b, a.start);
  return a.start.getTime() < b.end.getTime() && b.start.getTime() < a.end.getTime();
}

export function conflictsFor(
  trips: readonly TripRecord[],
  target: { vehicleId: string | null; driverId: string | null },
  window: TimeWindow,
  now: Date,
): Conflict[] {
  const conflicts: Conflict[] = [];
  for (const trip of trips) {
    if (!OCCUPYING_STATUSES.includes(trip.status)) continue;
    const interval = occupiedInterval(trip, now);
    if (!windowsOverlap(interval, window)) continue;
    const base = { orderId: trip.id, number: trip.number, start: interval.start, end: interval.end };
    if (target.vehicleId !== null && trip.vehicleId === target.vehicleId) conflicts.push({ ...base, resource: "vehicle" });
    if (target.driverId !== null && trip.driverId === target.driverId) conflicts.push({ ...base, resource: "driver" });
  }
  return conflicts;
}

async function allPages<T>(fetchPage: (offset: number) => Promise<Page<T>>): Promise<T[]> {
  const out: T[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await fetchPage(offset);
    out.push(...page.items);
    if (page.items.length === 0 || out.length >= page.total) return out;
  }
}

export interface FreeResources {
  window: TimeWindow;
  vehicles: VehicleRecord[];
  drivers: DriverRecord[];
}

/**
 * Active vehicles and drivers with no occupying trip in the window. Without a window it means "right now".
 * `excludeOrderId` ignores that order's own trip (used when re-assigning an already assigned order).
 */
export async function listFree(
  deps: OrdersDeps,
  companyId: string,
  window: TimeWindow | null,
  excludeOrderId: string | null = null,
): Promise<FreeResources> {
  const now = deps.now();
  const target = window ?? { start: now, end: now };
  const [vehicles, drivers, trips] = await Promise.all([
    allPages((offset) => deps.vehicles.list(companyId, { q: null, status: "active", kindId: null, limit: 100, offset })),
    allPages((offset) => deps.drivers.list(companyId, { q: null, status: "active", limit: 100, offset })),
    deps.orders.activeTrips(companyId, { window: target, excludeOrderId, vehicleId: null, driverId: null, now }),
  ]);
  const busyVehicles = new Set<string>();
  const busyDrivers = new Set<string>();
  for (const trip of trips) {
    if (!OCCUPYING_STATUSES.includes(trip.status) || !windowsOverlap(occupiedInterval(trip, now), target)) continue;
    if (trip.vehicleId !== null) busyVehicles.add(trip.vehicleId);
    if (trip.driverId !== null) busyDrivers.add(trip.driverId);
  }
  return {
    window: target,
    vehicles: vehicles.filter((vehicle) => !busyVehicles.has(vehicle.id)),
    drivers: drivers.filter((driver) => !busyDrivers.has(driver.id)),
  };
}