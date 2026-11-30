import { assertCanAssign } from "@/server/assignment/service";
import { notFound } from "@/server/domain/http";
import { ApiError } from "@/server/http";
import type { OrderRecord, OrdersActor, OrdersDeps } from "./ports";

/**
 * Assigns a vehicle and a driver to an order that is NEW (or ASSIGNED, to replace them). Order of checks:
 * 1. the part 5 checks (cargo compatibility and document readiness): on failure the 409 carries every reason,
 * 2. overlap with other trips, re-checked inside the same transaction that writes the assignment.
 */
export async function assignOrder(
  deps: OrdersDeps,
  actor: OrdersActor,
  orderId: string,
  input: { vehicleId: string; driverId: string },
): Promise<OrderRecord> {
  const order = await deps.orders.find(actor.companyId, orderId);
  if (order === null) throw notFound();
  if (order.status !== "NEW" && order.status !== "ASSIGNED") {
    throw new ApiError(409, "ORDER_NOT_ASSIGNABLE", { status: order.status });
  }

  const window = { start: order.plannedPickupAt, end: order.plannedDeliveryAt };
  await assertCanAssign(deps, actor.companyId, {
    cargoCategoryId: order.cargoCategoryId,
    vehicleId: input.vehicleId,
    driverId: input.driverId,
    window,
  });

  const [vehicle, driver] = await Promise.all([
    deps.vehicles.findById(actor.companyId, input.vehicleId),
    deps.drivers.findById(actor.companyId, input.driverId),
  ]);
  if (vehicle === null || driver === null) throw notFound();

  const result = await deps.orders.assign(actor.companyId, orderId, {
    vehicleId: vehicle.id,
    driverId: driver.id,
    window,
    actorId: actor.userId,
    now: deps.now(),
    note: `${vehicle.plate} · ${driver.fullName}`,
  });
  if (result.ok) return result.order;
  if (result.reason === "NOT_FOUND") throw notFound();
  if (result.reason === "NOT_ASSIGNABLE") throw new ApiError(409, "ORDER_NOT_ASSIGNABLE");
  throw new ApiError(409, "SCHEDULE_CONFLICT", {
    conflicts: result.conflicts.map((conflict) => ({
      orderId: conflict.orderId,
      number: conflict.number,
      resource: conflict.resource,
      start: conflict.start.toISOString(),
      end: conflict.end.toISOString(),
    })),
  });
}