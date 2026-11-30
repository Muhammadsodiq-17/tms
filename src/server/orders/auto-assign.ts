import { canCarry } from "@/server/cargo/rules";
import { checkReadiness } from "@/server/documents/readiness";
import type { SubjectKind } from "@/server/compliance/ports";
import { notFound } from "@/server/domain/http";
import { ApiError } from "@/server/http";
import { listFree } from "./availability";
import type { OrdersDeps, TimeWindow } from "./ports";

export interface Candidate {
  id: string;
  label: string;
  /** Number of document warnings (never blocking, or the candidate would not be listed). */
  warnings: number;
}
export interface Suggestion {
  window: { start: string; end: string };
  /** The first entry of each list is the proposal; the dispatcher confirms through the assign route. */
  vehicles: Candidate[];
  drivers: Candidate[];
}

const MAX_CANDIDATES = 3;
const MAX_CHECKS = 20;

async function firstReady<T extends { id: string }>(
  deps: OrdersDeps,
  companyId: string,
  subject: SubjectKind,
  items: readonly T[],
  label: (item: T) => string,
  window: TimeWindow,
): Promise<Candidate[]> {
  const found: Candidate[] = [];
  for (const item of items.slice(0, MAX_CHECKS)) {
    const readiness = await checkReadiness(deps, companyId, subject, item.id, window);
    if (readiness.ready) found.push({ id: item.id, label: label(item), warnings: readiness.warnings.length });
    if (found.length === MAX_CANDIDATES) break;
  }
  return found;
}

/**
 * Free vehicles that fit the weight and volume, may carry the cargo category and have ready documents,
 * best fit first (smallest sufficient capacity); free drivers with ready documents, by name.
 */
export async function suggestAssignment(deps: OrdersDeps, companyId: string, orderId: string): Promise<Suggestion> {
  const order = await deps.orders.find(companyId, orderId);
  if (order === null) throw notFound();
  if (order.status !== "NEW" && order.status !== "ASSIGNED") throw new ApiError(409, "ORDER_NOT_ASSIGNABLE", { status: order.status });

  const window = { start: order.plannedPickupAt, end: order.plannedDeliveryAt };
  const free = await listFree(deps, companyId, window, order.id);

  const fitting = [];
  for (const vehicle of free.vehicles) {
    if (vehicle.capacityKg < order.weightKg) continue;
    if (order.volumeM3 !== null && vehicle.capacityVolumeM3 !== null && vehicle.capacityVolumeM3 < order.volumeM3) continue;
    if (await canCarry(deps, companyId, order.cargoCategoryId, vehicle.kindId)) fitting.push(vehicle);
  }
  fitting.sort((a, b) => a.capacityKg - b.capacityKg || a.plate.localeCompare(b.plate));
  const drivers = [...free.drivers].sort((a, b) => a.fullName.localeCompare(b.fullName));

  const [vehicles, readyDrivers] = await Promise.all([
    firstReady(deps, companyId, "vehicle", fitting, (vehicle) => vehicle.plate, window),
    firstReady(deps, companyId, "driver", drivers, (driver) => driver.fullName, window),
  ]);
  return {
    window: { start: window.start.toISOString(), end: window.end.toISOString() },
    vehicles,
    drivers: readyDrivers,
  };
}