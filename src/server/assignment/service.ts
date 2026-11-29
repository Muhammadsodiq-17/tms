import { explainCarry, type CarryDecision } from "@/server/cargo/rules";
import type { ComplianceDeps } from "@/server/compliance/ports";
import { checkReadiness, type Readiness, type TripWindow } from "@/server/documents/readiness";
import { ApiError } from "@/server/http";

export interface AssignmentInput {
  cargoCategoryId: string;
  vehicleId: string | null;
  driverId: string | null;
  window: TripWindow;
}

export interface CargoCheck {
  /** false when no vehicle was given, so there is nothing to compare the category with. */
  checked: boolean;
  allowed: boolean | null;
  reason: CarryDecision["reason"] | null;
  categoryId: string;
  kindId: string | null;
}

export interface AssignmentCheck {
  ok: boolean;
  cargo: CargoCheck;
  vehicle: Readiness | null;
  driver: Readiness | null;
}

/**
 * Runs both checks every time (cargo compatibility and document readiness), so the caller sees every
 * problem at once. Everything is looked up inside the company; foreign ids are reported as missing (404).
 */
export async function checkAssignment(
  deps: ComplianceDeps,
  companyId: string,
  input: AssignmentInput,
): Promise<AssignmentCheck> {
  if (input.window.end.getTime() < input.window.start.getTime()) throw new ApiError(400, "INVALID_WINDOW");

  const category = await deps.cargo.findCategory(companyId, input.cargoCategoryId);
  if (category === null) throw new ApiError(404, "CATEGORY_NOT_FOUND");
  if (!category.isActive) throw new ApiError(400, "CATEGORY_INACTIVE");

  const vehicle = input.vehicleId === null ? null : await deps.vehicles.findById(companyId, input.vehicleId);
  if (input.vehicleId !== null && vehicle === null) throw new ApiError(404, "VEHICLE_NOT_FOUND");
  if (vehicle !== null && !vehicle.isActive) throw new ApiError(400, "VEHICLE_INACTIVE");

  const driver = input.driverId === null ? null : await deps.drivers.findById(companyId, input.driverId);
  if (input.driverId !== null && driver === null) throw new ApiError(404, "DRIVER_NOT_FOUND");
  if (driver !== null && !driver.isActive) throw new ApiError(400, "DRIVER_INACTIVE");

  const [decision, vehicleReadiness, driverReadiness] = await Promise.all([
    vehicle === null ? Promise.resolve(null) : explainCarry(deps, companyId, category.id, vehicle.kindId),
    vehicle === null ? Promise.resolve(null) : checkReadiness(deps, companyId, "vehicle", vehicle.id, input.window),
    driver === null ? Promise.resolve(null) : checkReadiness(deps, companyId, "driver", driver.id, input.window),
  ]);

  const cargo: CargoCheck = {
    checked: decision !== null,
    allowed: decision === null ? null : decision.allowed,
    reason: decision === null ? null : decision.reason,
    categoryId: category.id,
    kindId: vehicle === null ? null : vehicle.kindId,
  };
  const ok = cargo.allowed !== false && (vehicleReadiness?.ready ?? true) && (driverReadiness?.ready ?? true);
  return { ok, cargo, vehicle: vehicleReadiness, driver: driverReadiness };
}

/** Throws 409 CARGO_VEHICLE_INCOMPATIBLE or DOCUMENTS_BLOCKED (with the full check) when assignment is not allowed. */
export async function assertCanAssign(
  deps: ComplianceDeps,
  companyId: string,
  input: AssignmentInput,
): Promise<AssignmentCheck> {
  const check = await checkAssignment(deps, companyId, input);
  if (check.ok) return check;
  throw new ApiError(409, check.cargo.allowed === false ? "CARGO_VEHICLE_INCOMPATIBLE" : "DOCUMENTS_BLOCKED", { check });
}