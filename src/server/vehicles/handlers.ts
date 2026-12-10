import { requirePermission } from "@/server/auth/guards";
import { parseId, parseListQuery, parseOptionalId } from "@/server/domain/http";
import type { DomainDeps } from "@/server/domain/ports";
import { assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import { createVehicleSchema, updateVehicleSchema } from "./schema";
import { createVehicle, deleteVehicle, getVehicle, listVehicles, updateVehicle, type VehicleView } from "./service";
import { requireWritable } from "@/server/plans/writable";

export function expiryJson(expiry: VehicleView["expiry"]) {
  return {
    status: expiry.status,
    daysLeft: expiry.daysLeft,
    nextExpiresAt: expiry.nextExpiresAt === null ? null : expiry.nextExpiresAt.toISOString().slice(0, 10),
  };
}

function vehicleJson({ vehicle, expiry }: VehicleView) {
  return {
    id: vehicle.id,
    plate: vehicle.plate,
    kindId: vehicle.kindId,
    kind: vehicle.kind,
    make: vehicle.make,
    model: vehicle.model,
    year: vehicle.year,
    vin: vehicle.vin,
    capacityKg: vehicle.capacityKg,
    capacityVolumeM3: vehicle.capacityVolumeM3,
    odometerKm: vehicle.odometerKm,
    gpsDeviceId: vehicle.gpsDeviceId,
    isActive: vehicle.isActive,
    notes: vehicle.notes,
    expiry: expiryJson(expiry),
  };
}

export function handleListVehicles(request: Request, deps: DomainDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("VEHICLES", "VIEW")(request, deps);
    const query = { ...parseListQuery(request), kindId: parseOptionalId(request, "kindId") };
    const page = await listVehicles(deps, ctx.companyId, query);
    return jsonResponse({ items: page.items.map(vehicleJson), total: page.total });
  });
}

export function handleGetVehicle(request: Request, deps: DomainDeps, id: string): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("VEHICLES", "VIEW")(request, deps);
    return jsonResponse({ vehicle: vehicleJson(await getVehicle(deps, ctx.companyId, parseId(id))) });
  });
}

export function handleCreateVehicle(request: Request, deps: DomainDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("VEHICLES", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    const body = await readJson(request, createVehicleSchema);
    return jsonResponse({ vehicle: vehicleJson(await createVehicle(deps, ctx.companyId, body)) }, 201);
  });
}

export function handleUpdateVehicle(request: Request, deps: DomainDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("VEHICLES", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    const recordId = parseId(id);
    const patch = await readJson(request, updateVehicleSchema);
    return jsonResponse({ vehicle: vehicleJson(await updateVehicle(deps, ctx.companyId, recordId, patch)) });
  });
}

export function handleDeleteVehicle(request: Request, deps: DomainDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("VEHICLES", "DELETE")(request, deps);
    await requireWritable(request, deps, ctx);
    await deleteVehicle(deps, ctx.companyId, parseId(id));
    return jsonResponse({ ok: true });
  });
}
