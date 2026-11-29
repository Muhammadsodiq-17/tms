import { loadExpirySummaries, NO_EXPIRY, type ExpirySummary } from "@/server/documents/expiry";
import { assertDeleted, notFound } from "@/server/domain/http";
import type { DomainDeps, Page, VehicleInput, VehicleListQuery, VehicleRecord } from "@/server/domain/ports";
import { ApiError } from "@/server/http";
import { checkCanCreate, limitReachedError } from "@/server/plans/limits";
import type { CreateVehicleBody, UpdateVehicleBody } from "./schema";

export interface VehicleView {
  vehicle: VehicleRecord;
  expiry: ExpirySummary;
}

async function withExpiry(deps: DomainDeps, companyId: string, vehicles: VehicleRecord[]): Promise<VehicleView[]> {
  const summaries = await loadExpirySummaries(deps, companyId, "vehicle", vehicles.map((vehicle) => vehicle.id));
  return vehicles.map((vehicle) => ({ vehicle, expiry: summaries.get(vehicle.id) ?? NO_EXPIRY }));
}

async function viewOf(deps: DomainDeps, companyId: string, vehicle: VehicleRecord): Promise<VehicleView> {
  const [view] = await withExpiry(deps, companyId, [vehicle]);
  if (view === undefined) throw new Error("expiry lookup returned nothing");
  return view;
}

/** The kind must exist in this company (404 otherwise, same as a missing one) and still be active. */
async function assertUsableKind(deps: DomainDeps, companyId: string, kindId: string): Promise<void> {
  const kind = await deps.vehicleKinds.findById(companyId, kindId);
  if (kind === null) throw new ApiError(404, "KIND_NOT_FOUND");
  if (!kind.isActive) throw new ApiError(400, "KIND_INACTIVE");
}

export function toVehicleInput(body: CreateVehicleBody): VehicleInput {
  return {
    kindId: body.kindId,
    plate: body.plate,
    make: body.make ?? null,
    model: body.model ?? null,
    year: body.year ?? null,
    vin: body.vin ?? null,
    capacityKg: body.capacityKg,
    capacityVolumeM3: body.capacityVolumeM3 ?? null,
    odometerKm: body.odometerKm ?? 0,
    gpsDeviceId: body.gpsDeviceId ?? null,
    isActive: body.isActive ?? true,
    notes: body.notes ?? null,
  };
}

export async function listVehicles(
  deps: DomainDeps,
  companyId: string,
  query: VehicleListQuery,
): Promise<Page<VehicleView>> {
  const page = await deps.vehicles.list(companyId, query);
  return { items: await withExpiry(deps, companyId, page.items), total: page.total };
}

export async function getVehicle(deps: DomainDeps, companyId: string, id: string): Promise<VehicleView> {
  const vehicle = await deps.vehicles.findById(companyId, id);
  if (vehicle === null) throw notFound();
  return viewOf(deps, companyId, vehicle);
}

export async function createVehicle(deps: DomainDeps, companyId: string, body: CreateVehicleBody): Promise<VehicleView> {
  const usage = await checkCanCreate(deps.plans, companyId, "vehicles", deps.now());
  await assertUsableKind(deps, companyId, body.kindId);
  const result = await deps.vehicles.createWithinLimit(companyId, toVehicleInput(body), usage.vehicles.max);
  if (!result.ok) throw limitReachedError("vehicles", result.used, usage.vehicles.max, usage.plan.code);
  return viewOf(deps, companyId, result.vehicle);
}

export async function updateVehicle(
  deps: DomainDeps,
  companyId: string,
  id: string,
  patch: UpdateVehicleBody,
): Promise<VehicleView> {
  const existing = await deps.vehicles.findById(companyId, id);
  if (existing === null) throw notFound();
  if (patch.kindId !== undefined && patch.kindId !== existing.kindId) {
    await assertUsableKind(deps, companyId, patch.kindId);
  }
  // Bringing an archived vehicle back uses a seat again. (Plain pre-check: archive/restore races are not guarded.)
  if (patch.isActive === true && !existing.isActive) {
    await checkCanCreate(deps.plans, companyId, "vehicles", deps.now());
  }
  const updated = await deps.vehicles.update(companyId, id, patch);
  if (updated === null) throw notFound();
  return viewOf(deps, companyId, updated);
}

export async function deleteVehicle(deps: DomainDeps, companyId: string, id: string): Promise<void> {
  assertDeleted(await deps.vehicles.delete(companyId, id));
}