import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { hashToken } from "@/server/auth/session";
import { createTestWorld, NOW, sessionRequest } from "@/server/gps/testing";
import {
  createPrismaTrackingRepo,
  handleCreateLink,
  handleRevokeLinks,
  viewByToken,
  type TrackingDeps,
  type TrackingRepo,
} from "./public-link";

function setup() {
  const stored: Array<{ companyId: string; tokenHash: string }> = [];
  const links: TrackingRepo = {
    createLink: async (companyId, input) => {
      if (companyId !== "company-a" || input.orderId !== "order-a") return false;
      stored.push({ companyId, tokenHash: input.tokenHash });
      return true;
    },
    revokeLinks: async (companyId) => stored.filter((item) => item.companyId === companyId).length,
    view: async (tokenHash) =>
      stored.some((item) => item.tokenHash === tokenHash) ? { status: "IN_TRANSIT", position: null } : null,
  };
  const deps: TrackingDeps = { ...createTestWorld().deps, links };
  return { deps, links, stored };
}

describe("public tracking link", () => {
  it("returns the token once and stores its hash", async () => {
    const { deps, links, stored } = setup();
    const response = await handleCreateLink(sessionRequest("owner-a", "/x", { orderId: "order-a" }), deps);
    const { url } = (await response.json()) as { url: string };
    const token = url.split("/").pop() ?? "";
    expect(stored[0].tokenHash).toBe(hashToken(token));
    expect(await viewByToken(links, token, NOW)).toMatchObject({ status: "IN_TRANSIT" });
    expect(await viewByToken(links, "guess", NOW)).toBeNull();
  });

  it("blocks other companies and drivers", async () => {
    const { deps, stored } = setup();
    const create = (userId: string) => handleCreateLink(sessionRequest(userId, "/x", { orderId: "order-a" }), deps);
    expect((await create("owner-b")).status).toBe(404);
    expect((await create("driver-a")).status).toBe(403);
    await create("owner-a");
    const revoke = await handleRevokeLinks(sessionRequest("owner-b", "/x", { orderId: "order-a" }), deps);
    expect(await revoke.json()).toEqual({ revoked: 0 });
    expect(stored).toHaveLength(1);
  });

  it.each([
    ["IN_TRANSIT", 1],
    ["DELIVERED", 0],
    ["ASSIGNED", 0],
  ])("reads a position for %s orders %i time(s), scoped by company", async (status, times) => {
    const findPoint = vi.fn(async () => null);
    const db = {
      trackingLink: {
        findFirst: async () => ({
          id: "l",
          companyId: "company-a",
          order: { status, vehicleId: "veh-a", events: [{ createdAt: NOW }] },
        }),
        updateMany: async () => ({ count: 1 }),
      },
      gpsPoint: { findFirst: findPoint },
    } as unknown as PrismaClient;
    await createPrismaTrackingRepo(db, async () => false).view("hash", NOW);
    expect(findPoint).toHaveBeenCalledTimes(times);
    if (times === 1) {
      expect(findPoint).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ companyId: "company-a", source: "DRIVER_PHONE" }),
        }),
      );
    }
  });
});