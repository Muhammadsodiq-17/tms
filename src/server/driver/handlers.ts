import type { OrderStatus } from "@prisma/client";
import { z } from "zod";
import { requirePermission, type GuardDeps } from "@/server/auth/guards";
import type { GpsDeps } from "@/server/gps/ports";
import { savePoints } from "@/server/gps/service";
import { ApiError, assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import type { OrderRecord, OrderRepo } from "@/server/orders/ports";

export interface DriverDeps extends GuardDeps {
  readonly appUrl: string;
  readonly now: () => Date;
  readonly orders: Pick<OrderRepo, "list" | "find">;
  readonly drivers: { findByUserId(companyId: string, userId: string): Promise<{ id: string } | null> };
}

export interface DriverActor {
  companyId: string;
  userId: string;
  driverId: string;
}

export const SHARING_STATUSES: readonly OrderStatus[] = ["IN_TRANSIT", "LOADING", "ASSIGNED"];
const DAY_MS = 24 * 60 * 60 * 1000;
export const recordId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

export async function requireDriver(request: Request, deps: DriverDeps): Promise<DriverActor> {
  const ctx = await requirePermission("ORDERS", "VIEW")(request, deps);
  if (ctx.role !== "DRIVER") throw new ApiError(403, "FORBIDDEN");
  const driver = await deps.drivers.findByUserId(ctx.companyId, ctx.userId);
  if (driver === null) throw new ApiError(403, "NO_DRIVER_PROFILE");
  return { companyId: ctx.companyId, userId: ctx.userId, driverId: driver.id };
}

export async function ownOrder(deps: DriverDeps, actor: DriverActor, orderId: unknown): Promise<OrderRecord> {
  const id = recordId.safeParse(orderId);
  const order = id.success ? await deps.orders.find(actor.companyId, id.data) : null;
  if (order === null || order.driverId !== actor.driverId) throw new ApiError(404, "NOT_FOUND");
  return order;
}

async function listByStatus(deps: DriverDeps, actor: DriverActor, status: OrderStatus, from: Date | null) {
  const page = await deps.orders.list(actor.companyId, {
    q: null,
    type: null,
    status,
    clientId: null,
    vehicleId: null,
    driverId: actor.driverId,
    from,
    to: null,
    overdue: false,
    now: deps.now(),
    limit: 100,
    offset: 0,
  });
  return page.items;
}

/** The one order that is under way, otherwise the next assigned one. */
export async function activeOrder(deps: DriverDeps, actor: DriverActor): Promise<OrderRecord | null> {
  for (const status of SHARING_STATUSES) {
    const items = await listByStatus(deps, actor, status, null);
    const [first] = [...items].sort((a, b) => a.plannedPickupAt.getTime() - b.plannedPickupAt.getTime());
    if (first !== undefined) return first;
  }
  return null;
}

/** Kept for a day after delivery so the driver can still upload the proof. */
async function recentDelivery(deps: DriverDeps, actor: DriverActor): Promise<OrderRecord | null> {
  const now = deps.now().getTime();
  const items = await listByStatus(deps, actor, "DELIVERED", new Date(now - 30 * DAY_MS));
  const recent = items.filter((order) => (order.actualDeliveryAt?.getTime() ?? 0) > now - DAY_MS);
  recent.sort((a, b) => (b.actualDeliveryAt?.getTime() ?? 0) - (a.actualDeliveryAt?.getTime() ?? 0));
  return recent[0] ?? null;
}

export function handleCurrentOrder(request: Request, deps: DriverDeps): Promise<Response> {
  return handle(async () => {
    const actor = await requireDriver(request, deps);
    const order = (await activeOrder(deps, actor)) ?? (await recentDelivery(deps, actor));
    return jsonResponse({
      order:
        order === null
          ? null
          : {
              id: order.id,
              number: order.number,
              status: order.status,
              originCity: order.originCity,
              originAddress: order.originAddress,
              destinationCity: order.destinationCity,
              destinationAddress: order.destinationAddress,
              cargoDescription: order.cargoDescription,
              weightKg: order.weightKg,
            },
    });
  });
}

/** Ownership is checked here; the transition rules stay in the orders module. */
export function handleDriverStatus(
  request: Request,
  deps: DriverDeps,
  change: (request: Request, orderId: string) => Promise<Response>,
): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireDriver(request, deps);
    const order = await ownOrder(deps, actor, new URL(request.url).searchParams.get("orderId"));
    return change(request, order.id);
  });
}

const phonePoint = z.object({
  orderId: recordId,
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  speed: z.number().min(0).max(300).nullish(),
  heading: z.number().min(0).lt(360).nullish(),
  time: z.iso.datetime({ offset: true }),
});

export function handleDriverPoint(
  request: Request,
  deps: DriverDeps,
  gps: Pick<GpsDeps, "repo" | "publish">,
): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireDriver(request, deps);
    const body = await readJson(request, phonePoint);
    const order = await ownOrder(deps, actor, body.orderId);
    const active = await activeOrder(deps, actor);
    if (active === null || active.id !== order.id || order.vehicleId === null) {
      throw new ApiError(409, "ORDER_NOT_ACTIVE");
    }
    const time = new Date(body.time);
    if (Math.abs(deps.now().getTime() - time.getTime()) > 5 * 60 * 1000) throw new ApiError(400, "STALE_POINT");
    const result = await savePoints(gps, actor.companyId, [
      {
        integrationId: null,
        vehicleId: order.vehicleId,
        driverId: actor.driverId,
        deviceId: `phone:${actor.driverId}`,
        lat: body.lat,
        lng: body.lng,
        speed: body.speed ?? null,
        heading: body.heading ?? null,
        recordedAt: time,
        source: "DRIVER_PHONE",
      },
    ]);
    return jsonResponse(result);
  });
}