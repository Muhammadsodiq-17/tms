import type { OrderStatus } from "@prisma/client";
import { notFound } from "@/server/domain/http";
import type { Page } from "@/server/domain/ports";
import { ApiError } from "@/server/http";
import type { OrderEventRecord, OrderFields, OrderListQuery, OrderRecord, OrdersActor, OrdersDeps } from "./ports";
import { defaultOrderQuery, orderRuleIssues, patchFields, type UpdateOrderBody } from "./schema";
import { DRIVER_TARGETS, FINANCE_TARGETS, assertTransition, nextStatuses, overdueKind, type Overdue } from "./status";

export interface OrderView {
  order: OrderRecord;
  overdue: Overdue;
}

export const BOARD_COLUMNS: readonly OrderStatus[] = ["NEW", "ASSIGNED", "LOADING", "IN_TRANSIT", "DELIVERED", "INVOICED", "PAID"];

/** Drivers only ever see orders assigned to their own Driver profile. */
const canSee = (actor: OrdersActor, order: OrderRecord): boolean =>
  actor.role !== "DRIVER" || (actor.driverId !== null && order.driverId === actor.driverId);

async function assertClient(deps: OrdersDeps, companyId: string, clientId: string): Promise<void> {
  const client = await deps.clients.findById(companyId, clientId);
  if (client === null) throw new ApiError(404, "CLIENT_NOT_FOUND");
  if (!client.isActive) throw new ApiError(400, "CLIENT_INACTIVE");
}

async function assertCategory(deps: OrdersDeps, companyId: string, categoryId: string): Promise<void> {
  const category = await deps.cargo.findCategory(companyId, categoryId);
  if (category === null) throw new ApiError(404, "CATEGORY_NOT_FOUND");
  if (!category.isActive) throw new ApiError(400, "CATEGORY_INACTIVE");
}

export async function listOrders(deps: OrdersDeps, actor: OrdersActor, query: OrderListQuery): Promise<Page<OrderView>> {
  let scoped = query;
  if (actor.role === "DRIVER") {
    if (actor.driverId === null) return { items: [], total: 0 };
    scoped = { ...query, driverId: actor.driverId };
  }
  const page = await deps.orders.list(actor.companyId, scoped);
  return { items: page.items.map((order) => ({ order, overdue: overdueKind(order, query.now) })), total: page.total };
}

/** Statuses the actor may set by hand: no ASSIGNED (assign route), no INVOICED/PAID (finance); drivers get their three. */
export function manualNextStatuses(actor: OrdersActor, status: OrderStatus): OrderStatus[] {
  return nextStatuses(status).filter(
    (next) =>
      next !== "ASSIGNED" &&
      !FINANCE_TARGETS.includes(next) &&
      (actor.role !== "DRIVER" || DRIVER_TARGETS.includes(next)),
  );
}

export async function getOrder(
  deps: OrdersDeps,
  actor: OrdersActor,
  id: string,
): Promise<{ view: OrderView; events: OrderEventRecord[]; next: OrderStatus[] }> {
  const order = await deps.orders.find(actor.companyId, id);
  if (order === null || !canSee(actor, order)) throw notFound();
  const events = await deps.orders.events(actor.companyId, id);
  return { view: { order, overdue: overdueKind(order, deps.now()) }, events, next: manualNextStatuses(actor, order.status) };
}

export async function createOrder(deps: OrdersDeps, actor: OrdersActor, fields: OrderFields): Promise<OrderRecord> {
  await assertClient(deps, actor.companyId, fields.clientId);
  await assertCategory(deps, actor.companyId, fields.cargoCategoryId);
  return deps.orders.create(actor.companyId, fields, actor.userId, deps.now());
}

const SCHEDULING_FIELDS = ["cargoCategoryId", "plannedPickupAt", "plannedDeliveryAt"] as const;

export async function updateOrder(deps: OrdersDeps, actor: OrdersActor, id: string, body: UpdateOrderBody): Promise<OrderRecord> {
  const existing = await deps.orders.find(actor.companyId, id);
  if (existing === null) throw notFound();
  if (existing.status !== "NEW" && existing.status !== "ASSIGNED") throw new ApiError(409, "ORDER_LOCKED", { status: existing.status });

  const patch = patchFields(body);
  if (existing.status === "ASSIGNED") {
    const locked = SCHEDULING_FIELDS.filter((key) => key in patch);
    if (locked.length > 0) throw new ApiError(409, "FIELD_LOCKED", { fields: locked });
  }
  const issues = orderRuleIssues({ ...existing, ...patch });
  if (issues.length > 0) throw new ApiError(400, "VALIDATION_FAILED", { issues });

  if (patch.clientId !== undefined) await assertClient(deps, actor.companyId, patch.clientId);
  if (patch.cargoCategoryId !== undefined) await assertCategory(deps, actor.companyId, patch.cargoCategoryId);

  const result = await deps.orders.update(actor.companyId, id, patch, ["NEW", "ASSIGNED"]);
  if (result.ok) return result.order;
  if (result.reason === "NOT_FOUND") throw notFound();
  throw new ApiError(409, "ORDER_LOCKED");
}

export interface StatusOptions {
  reason?: string | null;
  note?: string | null;
  /** Only the invoice and payment modules pass this, to set INVOICED and PAID. */
  allowFinance?: boolean;
}

/** One checked step along the flow. Each success writes an OrderEvent in the same transaction. */
export async function changeStatus(
  deps: OrdersDeps,
  actor: OrdersActor,
  id: string,
  to: OrderStatus,
  options: StatusOptions = {},
): Promise<OrderRecord> {
  const order = await deps.orders.find(actor.companyId, id);
  if (order === null || !canSee(actor, order)) throw notFound();
  if (actor.role === "DRIVER" && !DRIVER_TARGETS.includes(to)) throw new ApiError(403, "DRIVER_STATUS_FORBIDDEN");
  if (to === "ASSIGNED") throw new ApiError(409, "ASSIGN_REQUIRED");
  if (FINANCE_TARGETS.includes(to) && options.allowFinance !== true) throw new ApiError(409, "STATUS_MANAGED_BY_FINANCE");
  assertTransition(order.status, to);

  const result = await deps.orders.transition(actor.companyId, id, {
    from: order.status,
    to,
    actorId: actor.userId,
    note: options.note ?? null,
    reason: to === "CANCELLED" ? (options.reason ?? null) : null,
    at: deps.now(),
  });
  if (result.ok) return result.order;
  if (result.reason === "NOT_FOUND") throw notFound();
  throw new ApiError(409, "STATUS_CONFLICT");
}

export function cancelOrder(deps: OrdersDeps, actor: OrdersActor, id: string, reason: string | null): Promise<OrderRecord> {
  return changeStatus(deps, actor, id, "CANCELLED", { reason });
}

export async function getBoard(
  deps: OrdersDeps,
  actor: OrdersActor,
  perColumn = 30,
): Promise<Array<{ status: OrderStatus; total: number; items: OrderView[] }>> {
  const now = deps.now();
  return Promise.all(
    BOARD_COLUMNS.map(async (status) => {
      const page = await listOrders(deps, actor, { ...defaultOrderQuery(now), status, limit: perColumn });
      return { status, total: page.total, items: page.items };
    }),
  );
}