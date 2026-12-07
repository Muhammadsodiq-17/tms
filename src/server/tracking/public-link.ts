import type { OrderStatus, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requirePermission, type GuardDeps } from "@/server/auth/guards";
import { hashToken, newToken } from "@/server/auth/session";
import { hasAddOn } from "@/server/gps/addon-gate";
import { ApiError, assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import { getOrdersDeps } from "@/server/orders/deps";

export interface PublicView {
  status: OrderStatus;
  position: { lat: number; lng: number; recordedAt: Date } | null;
}

export interface TrackingRepo {
  /** False when the order is not in this company. */
  createLink(
    companyId: string,
    input: { orderId: string; tokenHash: string; expiresAt: Date; createdById: string },
  ): Promise<boolean>;
  revokeLinks(companyId: string, orderId: string, now: Date): Promise<number>;
  view(tokenHash: string, now: Date): Promise<PublicView | null>;
}

export interface TrackingDeps extends GuardDeps {
  readonly appUrl: string;
  readonly now: () => Date;
  readonly links: TrackingRepo;
}

export function createPrismaTrackingRepo(
  db: PrismaClient,
  hasGps: (companyId: string) => Promise<boolean>,
): TrackingRepo {
  return {
    async createLink(companyId, input) {
      const order = await db.order.findFirst({ where: { id: input.orderId, companyId }, select: { id: true } });
      if (order === null) return false;
      const { tokenHash, ...rest } = input;
      await db.trackingLink.create({ data: { ...rest, companyId, token: tokenHash } });
      return true;
    },
    async revokeLinks(companyId, orderId, now) {
      const result = await db.trackingLink.updateMany({
        where: { companyId, orderId, revokedAt: null },
        data: { revokedAt: now },
      });
      return result.count;
    },
    async view(tokenHash, now) {
      const link = await db.trackingLink.findFirst({
        where: {
          token: tokenHash,
          revokedAt: null,
          expiresAt: { gt: now },
          company: { isActive: true, deletedAt: null },
        },
        select: {
          id: true,
          companyId: true,
          order: {
            select: {
              status: true,
              vehicleId: true,
              events: {
                where: { toStatus: "LOADING" },
                orderBy: { createdAt: "desc" },
                take: 1,
                select: { createdAt: true },
              },
            },
          },
        },
      });
      if (link === null) return null;
      await db.trackingLink.updateMany({
        where: { id: link.id, companyId: link.companyId },
        data: { lastViewedAt: now, viewCount: { increment: 1 } },
      });

      const { status, vehicleId, events } = link.order;
      const since = events[0]?.createdAt;
      if ((status !== "LOADING" && status !== "IN_TRANSIT") || vehicleId === null || since === undefined) {
        return { status, position: null };
      }
      const position = await db.gpsPoint.findFirst({
        where: {
          companyId: link.companyId,
          vehicleId,
          recordedAt: { gte: since },
          // Tracker data belongs to the paid add-on.
          ...((await hasGps(link.companyId)) ? {} : { source: "DRIVER_PHONE" as const }),
        },
        orderBy: { recordedAt: "desc" },
        select: { lat: true, lng: true, recordedAt: true },
      });
      return { status, position };
    },
  };
}

export async function viewByToken(
  links: Pick<TrackingRepo, "view">,
  token: string,
  now: Date,
): Promise<PublicView | null> {
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? links.view(hashToken(token), now) : null;
}

const orderId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const createBody = z.object({ orderId, hours: z.number().int().min(1).max(720).default(72) });
const revokeBody = z.object({ orderId });

async function requireEditor(request: Request, deps: TrackingDeps) {
  assertSameOrigin(request, deps.appUrl);
  const ctx = await requirePermission("ORDERS", "EDIT")(request, deps);
  if (ctx.role === "DRIVER") throw new ApiError(403, "FORBIDDEN");
  return ctx;
}

export function handleCreateLink(request: Request, deps: TrackingDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requireEditor(request, deps);
    const body = await readJson(request, createBody);
    const token = newToken();
    const expiresAt = new Date(deps.now().getTime() + body.hours * 60 * 60 * 1000);
    const created = await deps.links.createLink(ctx.companyId, {
      orderId: body.orderId,
      tokenHash: hashToken(token),
      expiresAt,
      createdById: ctx.userId,
    });
    if (!created) throw new ApiError(404, "NOT_FOUND");
    const url = new URL(`/track/${token}`, deps.appUrl).toString();
    return jsonResponse({ url, expiresAt: expiresAt.toISOString() }, 201);
  });
}

export function handleRevokeLinks(request: Request, deps: TrackingDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requireEditor(request, deps);
    const body = await readJson(request, revokeBody);
    return jsonResponse({ revoked: await deps.links.revokeLinks(ctx.companyId, body.orderId, deps.now()) });
  });
}

export function getTrackingDeps(): TrackingDeps {
  const base = getOrdersDeps();
  return {
    sessions: base.sessions,
    users: base.users,
    engine: base.engine,
    now: base.now,
    appUrl: base.appUrl,
    links: createPrismaTrackingRepo(prisma, (companyId) => hasAddOn(companyId, "GPS")),
  };
}