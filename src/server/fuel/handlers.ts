import { minorToJson } from "@/lib/money";
import { requireCompany, requirePermission } from "@/server/auth/guards";
import { isoDay } from "@/server/domain/fields";
import { parseId } from "@/server/domain/http";
import { assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import type { EntitlementRepo } from "@/server/plans/ports";
import { requireWritable } from "@/server/plans/writable";
import type { FuelDeps, FuelEntry } from "./ports";
import { anomalySettingSchema, createFuelSchema } from "./schema";
import {
  addFuelLog,
  listFuel,
  removeFuelLog,
  setAnomalyPercent,
  type ConsumptionInterval,
  type FuelActor,
} from "./service";

/** Entitlements are required here, because requireWritable does nothing without them. */
export type FuelHandlerDeps = FuelDeps & { readonly entitlements: EntitlementRepo };

const decimal2 = (centi: number): string => `${Math.floor(centi / 100)}.${String(centi % 100).padStart(2, "0")}`;

function fuelJson(entry: FuelEntry, interval: ConsumptionInterval | null) {
  return {
    id: entry.id,
    vehicleId: entry.vehicleId,
    driverId: entry.driverId,
    orderId: entry.orderId,
    liters: decimal2(entry.litersCenti),
    totalMinor: minorToJson(entry.totalMinor),
    currency: entry.currency,
    odometerKm: entry.odometerKm,
    station: entry.station,
    fullTank: entry.fullTank,
    filledAt: isoDay(entry.filledAt),
    consumption:
      interval === null
        ? null
        : {
            distanceKm: interval.distanceKm,
            centiPer100Km: interval.centiPer100Km,
            usualCentiPer100Km: interval.usualCentiPer100Km,
            anomaly: interval.anomaly,
          },
  };
}

async function actorFor(request: Request, deps: FuelHandlerDeps): Promise<FuelActor> {
  const { user, companyId } = await requireCompany(request, deps);
  return { companyId, userId: user.id, role: user.role };
}

export function handleListFuel(request: Request, deps: FuelHandlerDeps, vehicleId: string): Promise<Response> {
  return handle(async () => {
    const actor = await actorFor(request, deps);
    const result = await listFuel(deps, actor, parseId(vehicleId));
    return jsonResponse({
      anomalyPercent: result.anomalyPercent,
      items: result.items.map(({ entry, interval }) => fuelJson(entry, interval)),
    });
  });
}

export function handleCreateFuel(request: Request, deps: FuelHandlerDeps, vehicleId: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await actorFor(request, deps);
    // A driver is checked here and again, with the vehicle assignment, in the service.
    const permission =
      actor.role === "DRIVER" ? requirePermission("ORDERS", "VIEW") : requirePermission("VEHICLES", "EDIT");
    await permission(request, deps);
    await requireWritable(request, deps, actor);
    const id = parseId(vehicleId);
    const body = await readJson(request, createFuelSchema);
    return jsonResponse({ log: fuelJson(await addFuelLog(deps, actor, id, body), null) }, 201);
  });
}

export function handleDeleteFuel(
  request: Request,
  deps: FuelHandlerDeps,
  vehicleId: string,
  logId: string,
): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("VEHICLES", "DELETE")(request, deps);
    await requireWritable(request, deps, ctx);
    await removeFuelLog(deps, ctx, parseId(vehicleId), parseId(logId));
    return jsonResponse({ ok: true });
  });
}

export function handleUpdateFuelSettings(request: Request, deps: FuelHandlerDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("SETTINGS", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    const { percent } = await readJson(request, anomalySettingSchema);
    await setAnomalyPercent(deps, ctx, percent);
    return jsonResponse({ anomalyPercent: percent });
  });
}