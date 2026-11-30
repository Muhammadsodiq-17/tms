import { OCCUPYING_STATUSES, occupiedInterval, windowsOverlap } from "@/server/orders/availability";
import type { OrdersActor, OrdersDeps, TripRecord } from "@/server/orders/ports";
import { overdueKind } from "@/server/orders/status";

const DAY_MS = 86_400_000;

export interface ScheduleTrip {
  id: string;
  number: string;
  status: string;
  originCity: string;
  destinationCity: string;
  start: string;
  end: string;
  /** Overlaps another occupying trip of the same vehicle or driver. */
  conflict: boolean;
  overdue: boolean;
  /** Display row inside the resource row, so overlapping trips are drawn one under the other. */
  lane: number;
}
export interface ScheduleRow {
  id: string;
  label: string;
  trips: ScheduleTrip[];
  lanes: number;
  /** Number of conflicting pairs. */
  conflicts: number;
}
export interface Schedule {
  from: string;
  to: string;
  vehicles: ScheduleRow[];
  drivers: ScheduleRow[];
  conflictCount: number;
}

function buildRow(ref: { id: string; label: string }, trips: readonly TripRecord[], now: Date): ScheduleRow {
  const sorted = [...trips].sort((a, b) => a.plannedPickupAt.getTime() - b.plannedPickupAt.getTime() || a.number.localeCompare(b.number));
  const occupying = sorted.filter((trip) => OCCUPYING_STATUSES.includes(trip.status));
  const conflicting = new Set<string>();
  let pairs = 0;
  for (let i = 0; i < occupying.length; i += 1) {
    for (let j = i + 1; j < occupying.length; j += 1) {
      const a = occupying[i];
      const b = occupying[j];
      if (a === undefined || b === undefined) continue;
      if (windowsOverlap(occupiedInterval(a, now), occupiedInterval(b, now))) {
        conflicting.add(a.id);
        conflicting.add(b.id);
        pairs += 1;
      }
    }
  }
  const laneEnds: number[] = [];
  const scheduled = sorted.map((trip): ScheduleTrip => {
    const start = trip.plannedPickupAt.getTime();
    let lane = laneEnds.findIndex((end) => end <= start);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = Math.max(occupiedInterval(trip, now).end.getTime(), start + 1);
    return {
      id: trip.id,
      number: trip.number,
      status: trip.status,
      originCity: trip.originCity,
      destinationCity: trip.destinationCity,
      start: trip.plannedPickupAt.toISOString(),
      end: trip.plannedDeliveryAt.toISOString(),
      conflict: conflicting.has(trip.id),
      overdue: overdueKind(trip, now) === "delivery",
      lane,
    };
  });
  return { id: ref.id, label: ref.label, trips: scheduled, lanes: Math.max(laneEnds.length, 1), conflicts: pairs };
}

/**
 * Trips (not cancelled) per active vehicle and per active driver in [from, from + days). Drivers get only
 * their own trips, their own row and the vehicles those trips use.
 */
export async function getSchedule(
  deps: OrdersDeps,
  actor: OrdersActor,
  range: { from: Date; days: number },
): Promise<Schedule> {
  const to = new Date(range.from.getTime() + range.days * DAY_MS);
  const now = deps.now();
  const [subjects, all] = await Promise.all([
    deps.documentControl.activeSubjects(actor.companyId),
    deps.orders.scheduleTrips(actor.companyId, range.from, to),
  ]);
  const isDriver = actor.role === "DRIVER";
  const trips = isDriver ? all.filter((trip) => actor.driverId !== null && trip.driverId === actor.driverId) : all;
  const vehicleRefs = isDriver ? subjects.vehicles.filter((vehicle) => trips.some((trip) => trip.vehicleId === vehicle.id)) : subjects.vehicles;
  const driverRefs = isDriver ? subjects.drivers.filter((driver) => driver.id === actor.driverId) : subjects.drivers;

  const vehicles = vehicleRefs.map((ref) => buildRow(ref, trips.filter((trip) => trip.vehicleId === ref.id), now));
  const drivers = driverRefs.map((ref) => buildRow(ref, trips.filter((trip) => trip.driverId === ref.id), now));
  const conflictCount = [...vehicles, ...drivers].reduce((sum, row) => sum + row.conflicts, 0);
  return { from: range.from.toISOString(), to: to.toISOString(), vehicles, drivers, conflictCount };
}