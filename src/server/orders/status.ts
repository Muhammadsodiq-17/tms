import type { OrderStatus } from "@prisma/client";
import { ApiError } from "@/server/http";

export const STATUS_FLOW: readonly OrderStatus[] = ["NEW", "ASSIGNED", "LOADING", "IN_TRANSIT", "DELIVERED", "INVOICED", "PAID"];
export const ACTIVE_STATUSES: readonly OrderStatus[] = ["NEW", "ASSIGNED", "LOADING", "IN_TRANSIT"];

/** The only statuses a driver may set, and only on their own orders. */
export const DRIVER_TARGETS: readonly OrderStatus[] = ["LOADING", "IN_TRANSIT", "DELIVERED"];
/** Set by the invoice and payment modules, never by hand. */
export const FINANCE_TARGETS: readonly OrderStatus[] = ["INVOICED", "PAID"];

// One step forward only. CANCELLED is possible from every state before DELIVERED.
const NEXT: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  NEW: ["ASSIGNED", "CANCELLED"],
  ASSIGNED: ["LOADING", "CANCELLED"],
  LOADING: ["IN_TRANSIT", "CANCELLED"],
  IN_TRANSIT: ["DELIVERED", "CANCELLED"],
  DELIVERED: ["INVOICED"],
  INVOICED: ["PAID"],
  PAID: [],
  CANCELLED: [],
};

export const nextStatuses = (from: OrderStatus): readonly OrderStatus[] => NEXT[from];
export const canTransition = (from: OrderStatus, to: OrderStatus): boolean => NEXT[from].includes(to);
export const isCancellable = (status: OrderStatus): boolean => canTransition(status, "CANCELLED");

export function assertTransition(from: OrderStatus, to: OrderStatus): void {
  if (!canTransition(from, to)) throw new ApiError(409, "INVALID_TRANSITION", { from, to });
}

export type Overdue = "pickup" | "delivery" | null;

/**
 * "delivery": planned delivery has passed and the trip is not delivered or cancelled.
 * "pickup": not loaded yet although the planned pickup has passed.
 */
export function overdueKind(
  order: { status: OrderStatus; plannedPickupAt: Date; plannedDeliveryAt: Date },
  now: Date,
): Overdue {
  if (!ACTIVE_STATUSES.includes(order.status)) return null;
  if (order.plannedDeliveryAt.getTime() < now.getTime()) return "delivery";
  if ((order.status === "NEW" || order.status === "ASSIGNED") && order.plannedPickupAt.getTime() < now.getTime()) return "pickup";
  return null;
}