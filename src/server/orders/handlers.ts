import { recordAudit } from "@/server/audit/log";
import { minorToJson } from "@/lib/money";
import { requirePermission, type AuthContext } from "@/server/auth/guards";
import { parseId } from "@/server/domain/http";
import { assertSameOrigin, handle, jsonResponse, readJson, ApiError } from "@/server/http";
import { assignOrder } from "./assign";
import { suggestAssignment } from "./auto-assign";
import { listFree } from "./availability";
import type { OrderEventRecord, OrderRecord, OrdersActor, OrdersDeps } from "./ports";
import { assignSchema, createOrderSchema, parseOrderListParams, statusSchema, updateOrderSchema } from "./schema";
import { cancelOrder, changeStatus, createOrder, getOrder, listOrders, updateOrder } from "./service";
import { overdueKind } from "./status";
import { parseInstant } from "@/server/assignment/handlers";
import { requireWritable } from "@/server/plans/writable";

const iso = (date: Date | null): string | null => (date === null ? null : date.toISOString());

export function orderJson(order: OrderRecord, now: Date) {
  return {
    id: order.id,
    number: order.number,
    type: order.type,
    status: order.status,
    overdue: overdueKind(order, now),
    clientId: order.clientId,
    clientName: order.clientName,
    vehicleId: order.vehicleId,
    vehiclePlate: order.vehiclePlate,
    driverId: order.driverId,
    driverName: order.driverName,
    cargoCategoryId: order.cargoCategoryId,
    categoryCode: order.categoryCode,
    categoryName: order.categoryName,
    categoryNameRu: order.categoryNameRu,
    categoryNameEn: order.categoryNameEn,
    cargoDescription: order.cargoDescription,
    weightKg: order.weightKg,
    volumeM3: order.volumeM3,
    priceMinor: minorToJson(order.priceMinor),
    currency: order.currency,
    originCountry: order.originCountry,
    originCity: order.originCity,
    originAddress: order.originAddress,
    destinationCountry: order.destinationCountry,
    destinationCity: order.destinationCity,
    destinationAddress: order.destinationAddress,
    plannedPickupAt: iso(order.plannedPickupAt),
    plannedDeliveryAt: iso(order.plannedDeliveryAt),
    actualPickupAt: iso(order.actualPickupAt),
    actualDeliveryAt: iso(order.actualDeliveryAt),
    borderCrossing: order.borderCrossing,
    customsNotes: order.customsNotes,
    cmrNumber: order.cmrNumber,
    notes: order.notes,
    cancelledAt: iso(order.cancelledAt),
    cancelReason: order.cancelReason,
    createdAt: iso(order.createdAt),
  };
}

const eventJson = (event: OrderEventRecord) => ({
  id: event.id,
  type: event.type,
  fromStatus: event.fromStatus,
  toStatus: event.toStatus,
  note: event.note,
  actorName: event.actorName,
  createdAt: event.createdAt.toISOString(),
});

export async function resolveActor(deps: OrdersDeps, ctx: AuthContext): Promise<OrdersActor> {
  const driver = ctx.role === "DRIVER" ? await deps.drivers.findByUserId(ctx.companyId, ctx.userId) : null;
  return { companyId: ctx.companyId, userId: ctx.userId, role: ctx.role, driverId: driver === null ? null : driver.id };
}

/** ORDERS VIEW. Drivers pass here and are then scoped to their own orders. */
export async function requireOrdersViewer(request: Request, deps: OrdersDeps): Promise<OrdersActor> {
  return resolveActor(deps, await requirePermission("ORDERS", "VIEW")(request, deps));
}

/** ORDERS EDIT, and never a driver, whatever the matrix says. */
export async function requireOrdersEditor(request: Request, deps: OrdersDeps): Promise<OrdersActor> {
  const ctx = await requirePermission("ORDERS", "EDIT")(request, deps);
  await requireWritable(request, deps, ctx);
  if (ctx.role === "DRIVER") throw new ApiError(403, "FORBIDDEN");
  return resolveActor(deps, ctx);
}

/** Status changes: ORDERS EDIT for staff; drivers need only ORDERS VIEW and are limited to their own orders and targets. */
async function requireStatusMover(request: Request, deps: OrdersDeps): Promise<OrdersActor> {
  const ctx = await requirePermission("ORDERS", "VIEW")(request, deps);
  // The driver app stays usable when the subscription has expired; staff writes are blocked.
  if (ctx.role !== "DRIVER") await requireWritable(request, deps, ctx);
  if (ctx.role !== "DRIVER" && !(await deps.engine.can(ctx.companyId, ctx.role, "ORDERS", "EDIT"))) {
    throw new ApiError(403, "FORBIDDEN");
  }
  return resolveActor(deps, ctx);
}

export function handleListOrders(request: Request, deps: OrdersDeps): Promise<Response> {
  return handle(async () => {
    const actor = await requireOrdersViewer(request, deps);
    const now = deps.now();
    const page = await listOrders(deps, actor, parseOrderListParams(new URL(request.url).searchParams, now));
    return jsonResponse({ items: page.items.map((view) => orderJson(view.order, now)), total: page.total });
  });
}

export function handleCreateOrder(request: Request, deps: OrdersDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireOrdersEditor(request, deps);
    const fields = await readJson(request, createOrderSchema);
    return jsonResponse({ order: orderJson(await createOrder(deps, actor, fields), deps.now()) }, 201);
  });
}

export function handleGetOrder(request: Request, deps: OrdersDeps, id: string): Promise<Response> {
  return handle(async () => {
    const actor = await requireOrdersViewer(request, deps);
    const { view, events, next } = await getOrder(deps, actor, parseId(id));
    return jsonResponse({ order: orderJson(view.order, deps.now()), events: events.map(eventJson), nextStatuses: next });
  });
}

export function handleUpdateOrder(request: Request, deps: OrdersDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireOrdersEditor(request, deps);
    const recordId = parseId(id);
    const body = await readJson(request, updateOrderSchema);
    return jsonResponse({ order: orderJson(await updateOrder(deps, actor, recordId, body), deps.now()) });
  });
}

export function handleChangeStatus(request: Request, deps: OrdersDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireStatusMover(request, deps);
    const recordId = parseId(id);
    const body = await readJson(request, statusSchema);
    const previous = await deps.orders.find(actor.companyId, recordId);
    const order =
      body.status === "CANCELLED"
        ? await cancelOrder(deps, actor, recordId, body.reason ?? null)
        : await changeStatus(deps, actor, recordId, body.status, { note: body.note ?? null });
    await recordAudit(request, deps, { companyId: actor.companyId, actorId: actor.userId, actorRole: null, action: body.status === "CANCELLED" ? "orders.cancel" : "orders.status", entityType: "Order", entityId: recordId, before: { status: previous?.status ?? null }, after: { status: order.status, reason: body.status === "CANCELLED" ? (body.reason ?? null) : null } });
    return jsonResponse({ order: orderJson(order, deps.now()) });
  });
}

export function handleAssignOrder(request: Request, deps: OrdersDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireOrdersEditor(request, deps);
    const recordId = parseId(id);
    const body = await readJson(request, assignSchema);
    const previous = await deps.orders.find(actor.companyId, recordId);
    const order = await assignOrder(deps, actor, recordId, body);
    await recordAudit(request, deps, { companyId: actor.companyId, actorId: actor.userId, actorRole: null, action: previous?.status === "ASSIGNED" ? "orders.reassign" : "orders.assign", entityType: "Order", entityId: recordId, before: { vehicleId: previous?.vehicleId ?? null, driverId: previous?.driverId ?? null }, after: { vehicleId: body.vehicleId, driverId: body.driverId } });
    return jsonResponse({ order: orderJson(order, deps.now()) });
  });
}

export function handleSuggestAssignment(request: Request, deps: OrdersDeps, id: string): Promise<Response> {
  return handle(async () => {
    const actor = await requireOrdersEditor(request, deps);
    return jsonResponse({ suggestion: await suggestAssignment(deps, actor.companyId, parseId(id)) });
  });
}

/** Free vehicles and drivers for ?from=&to= (instants), or right now without a window. */
export function handleAvailability(request: Request, deps: OrdersDeps): Promise<Response> {
  return handle(async () => {
    const actor = await requireOrdersEditor(request, deps);
    const params = new URL(request.url).searchParams;
    const from = params.get("from");
    const to = params.get("to");
    let window = null;
    if (from !== null || to !== null) {
      const start = from === null ? null : parseInstant(from);
      const end = to === null ? null : parseInstant(to);
      if (start === null || end === null || end.getTime() < start.getTime()) throw new ApiError(400, "INVALID_WINDOW");
      window = { start, end };
    }
    const free = await listFree(deps, actor.companyId, window);
    return jsonResponse({
      window: { start: free.window.start.toISOString(), end: free.window.end.toISOString() },
      vehicles: free.vehicles.map((vehicle) => ({ id: vehicle.id, plate: vehicle.plate, kindId: vehicle.kindId, capacityKg: vehicle.capacityKg })),
      drivers: free.drivers.map((driver) => ({ id: driver.id, fullName: driver.fullName })),
    });
  });
}
