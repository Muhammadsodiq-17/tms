import type { OrderStatus } from "@prisma/client";
import { ApiError } from "@/server/http";
import type { OrderRecord, OrdersDeps } from "@/server/orders/ports";
import type { InvoicesActor } from "./ports";

type RollbackDeps = Pick<OrdersDeps, "orders" | "audit" | "now">;

/** The only backward moves that exist: void an invoice, void a payment that takes an invoice out of PAID. */
const ALLOWED_ROLLBACKS: ReadonlyArray<readonly [OrderStatus, OrderStatus]> = [
  ["INVOICED", "DELIVERED"],
  ["PAID", "INVOICED"],
];

const MAX_REASON = 500;

export const isAllowedRollback = (from: OrderStatus, to: OrderStatus): boolean =>
  ALLOWED_ROLLBACKS.some(([allowedFrom, allowedTo]) => allowedFrom === from && allowedTo === to);

/**
 * Internal, for the invoice and payment services only; no route calls it. It does not touch the order
 * status machine: it uses the repo's compare-and-set transition, which writes the one STATUS_CHANGE
 * OrderEvent itself (the reason travels in change.note), and then writes an audit row (two steps, not
 * one transaction). transition() stamps actualDeliveryAt from change.at whenever the target is
 * DELIVERED, so INVOICED -> DELIVERED passes the existing delivery time as `at` and keeps it; only a
 * missing delivery time falls back to now.
 */
export async function rollbackOrderStatus(
  deps: RollbackDeps,
  actor: InvoicesActor,
  orderId: string,
  from: OrderStatus,
  to: OrderStatus,
  reason: string,
): Promise<OrderRecord> {
  if (!isAllowedRollback(from, to)) throw new ApiError(409, "ROLLBACK_NOT_ALLOWED", { from, to });
  const cleanReason = reason.trim();
  if (cleanReason === "" || cleanReason.length > MAX_REASON) {
    throw new ApiError(400, "VALIDATION_FAILED", { issues: [{ path: "reason", message: "INVALID_LENGTH" }] });
  }

  const order = await deps.orders.find(actor.companyId, orderId);
  if (order === null) throw new ApiError(404, "ORDER_NOT_FOUND", { orderId });
  if (order.status !== from) throw new ApiError(409, "ORDER_STATUS_MISMATCH", { orderId, expected: from, status: order.status });

  const at = to === "DELIVERED" ? (order.actualDeliveryAt ?? deps.now()) : deps.now();
  const result = await deps.orders.transition(actor.companyId, orderId, {
    from,
    to,
    actorId: actor.userId,
    note: `Rollback ${from} -> ${to}: ${cleanReason}`,
    reason: null,
    at,
  });
  if (!result.ok) {
    if (result.reason === "NOT_FOUND") throw new ApiError(404, "ORDER_NOT_FOUND", { orderId });
    throw new ApiError(409, "ORDER_STATUS_MISMATCH", { orderId, expected: from });
  }

  await deps.audit.write({
    companyId: actor.companyId,
    actorId: actor.userId,
    actorRole: actor.role,
    action: "order.status_rollback",
    entityType: "Order",
    entityId: orderId,
    before: { status: from },
    after: { status: to, reason: cleanReason, orderNumber: order.number },
    ip: actor.ip,
    userAgent: actor.userAgent,
  });
  return result.order;
}