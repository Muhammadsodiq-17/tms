import type { PermissionAction, PermissionArea, Role } from "@prisma/client";
import { notFound } from "@/server/domain/http";
import { ApiError } from "@/server/http";
import type { Assignment, FuelDeps, FuelEntry } from "./ports";
import type { CreateFuelBody } from "./schema";

const DAY_MS = 86_400_000;
export const BASELINE_MIN = 3;
export const BASELINE_MAX = 10;

export interface FuelActor {
  companyId: string;
  userId: string;
  role: Role;
}

export interface ConsumptionInterval {
  /** The full-tank fill that closes the interval. */
  entryId: string;
  distanceKm: number;
  litersCenti: number;
  /** Hundredths of a litre per 100 km (3050 = 30.50 L/100 km). */
  centiPer100Km: number;
  usualCentiPer100Km: number | null;
  anomaly: boolean;
}

// ───────────── Consumption ─────────────

function sortFills(entries: readonly FuelEntry[]): FuelEntry[] {
  return [...entries].sort(
    (a, b) =>
      a.filledAt.getTime() - b.filledAt.getTime() ||
      (a.odometerKm ?? -1) - (b.odometerKm ?? -1) ||
      a.createdAt.getTime() - b.createdAt.getTime(),
  );
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const low = sorted[Math.floor((sorted.length - 1) / 2)] ?? 0;
  const high = sorted[Math.ceil((sorted.length - 1) / 2)] ?? 0;
  return Math.round((low + high) / 2);
}

/**
 * Full-to-full method: the fuel added after one full tank, up to and including the next full tank,
 * is what was burnt over the distance between the two odometer readings.
 * An interval is anomalous when it is more than `anomalyPercent` above the vehicle's usual value.
 */
export function computeIntervals(entries: readonly FuelEntry[], anomalyPercent: number): ConsumptionInterval[] {
  const intervals: ConsumptionInterval[] = [];
  const history: number[] = [];
  let startKm: number | null = null;
  let burntCenti = 0;

  for (const entry of sortFills(entries)) {
    if (startKm !== null) burntCenti += entry.litersCenti;
    if (!entry.fullTank || entry.odometerKm === null) continue;
    // A second full fill at the same reading belongs to the next interval.
    if (entry.odometerKm === startKm) continue;

    if (startKm !== null && entry.odometerKm > startKm) {
      const distanceKm: number = entry.odometerKm - startKm;
      const centiPer100Km = Math.round((burntCenti * 100) / distanceKm);
      const usual = history.length >= BASELINE_MIN ? median(history.slice(-BASELINE_MAX)) : null;
      intervals.push({
        entryId: entry.id,
        distanceKm,
        litersCenti: burntCenti,
        centiPer100Km,
        usualCentiPer100Km: usual,
        anomaly: usual !== null && centiPer100Km * 100 > usual * (100 + anomalyPercent),
      });
      history.push(centiPer100Km);
    }
    startKm = entry.odometerKm;
    burntCenti = 0;
  }
  return intervals;
}

// ───────────── Access ─────────────

async function assertCan(
  deps: FuelDeps,
  actor: FuelActor,
  area: PermissionArea,
  action: PermissionAction,
): Promise<void> {
  if (!(await deps.engine.can(actor.companyId, actor.role, area, action))) throw new ApiError(403, "FORBIDDEN");
}

async function assertVehicle(deps: FuelDeps, companyId: string, vehicleId: string): Promise<void> {
  if ((await deps.vehicles.findById(companyId, vehicleId)) === null) throw notFound();
}

/** The vehicles a DRIVER may log fuel for right now. Empty for an unlinked or archived driver. */
export async function listDriverAssignments(
  deps: FuelDeps,
  actor: FuelActor,
): Promise<{ driverId: string | null; assignments: Assignment[] }> {
  await assertCan(deps, actor, "ORDERS", "VIEW");
  const driver = await deps.drivers.findByUserId(actor.companyId, actor.userId);
  if (driver === null || !driver.isActive) return { driverId: null, assignments: [] };
  return { driverId: driver.id, assignments: await deps.fuel.activeAssignments(actor.companyId, driver.id) };
}

/** Decides who the log belongs to. A driver's own identity always wins over the request body. */
async function resolveWriter(
  deps: FuelDeps,
  actor: FuelActor,
  vehicleId: string,
  requestedDriverId: string | null,
): Promise<{ driverId: string | null; orderId: string | null }> {
  if (actor.role === "DRIVER") {
    const { driverId, assignments } = await listDriverAssignments(deps, actor);
    const assignment = assignments.find((item) => item.vehicleId === vehicleId);
    // The same answer for an unassigned, unknown or foreign vehicle, so ids cannot be probed.
    if (driverId === null || assignment === undefined) throw new ApiError(403, "VEHICLE_NOT_ASSIGNED");
    return { driverId, orderId: assignment.orderId };
  }
  await assertCan(deps, actor, "VEHICLES", "EDIT");
  if (requestedDriverId !== null && (await deps.drivers.findById(actor.companyId, requestedDriverId)) === null) {
    throw new ApiError(404, "DRIVER_NOT_FOUND");
  }
  return { driverId: requestedDriverId, orderId: null };
}

// ───────────── Use cases ─────────────

export async function addFuelLog(
  deps: FuelDeps,
  actor: FuelActor,
  vehicleId: string,
  body: CreateFuelBody,
): Promise<FuelEntry> {
  const writer = await resolveWriter(deps, actor, vehicleId, body.driverId ?? null);
  await assertVehicle(deps, actor.companyId, vehicleId);
  // One day of slack covers time zones ahead of UTC.
  if (body.filledAt.getTime() > deps.now().getTime() + DAY_MS) throw new ApiError(400, "FUTURE_DATE");

  const odometerKm = body.odometerKm ?? null;
  if (odometerKm !== null) {
    const existing = await deps.fuel.listByVehicle(actor.companyId, vehicleId);
    const conflicts = existing.some(
      (entry) =>
        entry.odometerKm !== null &&
        ((entry.filledAt < body.filledAt && entry.odometerKm > odometerKm) ||
          (entry.filledAt > body.filledAt && entry.odometerKm < odometerKm)),
    );
    if (conflicts) throw new ApiError(409, "ODOMETER_CONFLICT");
  }

  return deps.fuel.create(actor.companyId, {
    vehicleId,
    driverId: writer.driverId,
    orderId: writer.orderId,
    litersCenti: body.litersCenti,
    totalMinor: body.totalMinor,
    currency: body.currency,
    odometerKm,
    station: body.station ?? null,
    fullTank: body.fullTank ?? true,
    filledAt: body.filledAt,
  });
}

export async function listFuel(deps: FuelDeps, actor: FuelActor, vehicleId: string) {
  await assertCan(deps, actor, "VEHICLES", "VIEW");
  await assertVehicle(deps, actor.companyId, vehicleId);
  const [entries, anomalyPercent] = await Promise.all([
    deps.fuel.listByVehicle(actor.companyId, vehicleId),
    deps.fuel.anomalyPercent(actor.companyId),
  ]);
  const intervals = computeIntervals(entries, anomalyPercent);
  const byEntry = new Map(intervals.map((interval) => [interval.entryId, interval]));
  const items = sortFills(entries)
    .reverse()
    .map((entry) => ({ entry, interval: byEntry.get(entry.id) ?? null }));
  /** `intervals` is oldest first, ready for the chart. */
  return { anomalyPercent, items, intervals };
}

export async function removeFuelLog(deps: FuelDeps, actor: FuelActor, vehicleId: string, id: string): Promise<void> {
  await assertCan(deps, actor, "VEHICLES", "DELETE");
  if (!(await deps.fuel.delete(actor.companyId, vehicleId, id))) throw notFound();
}

export async function setAnomalyPercent(deps: FuelDeps, actor: FuelActor, percent: number): Promise<void> {
  await assertCan(deps, actor, "SETTINGS", "EDIT");
  await deps.fuel.setAnomalyPercent(actor.companyId, percent);
}
