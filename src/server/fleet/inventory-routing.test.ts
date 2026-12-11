import type { AddOnCode, SubscriptionStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  handleCreateItem,
  handleCreateMovement,
  handleDeleteItem,
  handleGetItem,
  handleListItems,
  handleUpdateItem,
} from "@/server/inventory/handlers";
import type { InventoryRepo, ItemRecord } from "@/server/inventory/ports";
import { hasFeature } from "@/server/plans/entitlements";
import type { EntitlementRepo } from "@/server/plans/ports";
import { handleOptimizeRoute } from "@/server/routing/handlers";
import { createStubRoutingProvider } from "@/server/routing/stub";
import { createDomainWorld } from "../../../tests/helpers/domain";
import { bodyOf, jsonRequest } from "../../../tests/helpers/memory";

const ITEM = { sku: "OIL", name: "Motor moyi", currency: "UZS" };
const ROUTE = { start: { id: "s", lat: 0, lng: 0 }, stops: [{ id: "a", lat: 0, lng: 1 }] };

async function setup() {
  const world = createDomainWorld();
  const items: Array<ItemRecord & { companyId: string }> = [];
  const plans = new Map<string, { status: SubscriptionStatus; addOns: AddOnCode[] }>();
  const find = (companyId: string, id: string) => items.find((item) => item.companyId === companyId && item.id === id);

  const inventory: InventoryRepo = {
    async list(companyId) {
      const rows = items.filter((item) => item.companyId === companyId);
      return { items: rows, total: rows.length };
    },
    async findById(companyId, id) {
      const item = find(companyId, id);
      return item === undefined ? null : { ...item };
    },
    async create(companyId, input) {
      const item = { ...input, companyId, id: `item-${items.length + 1}`, quantityOnHand: 0 };
      items.push(item);
      return { ...item };
    },
    async update(companyId, id, patch) {
      const item = find(companyId, id);
      if (item === undefined) return null;
      Object.assign(item, patch);
      return { ...item };
    },
    async delete(companyId, id) {
      const index = items.findIndex((item) => item.companyId === companyId && item.id === id);
      if (index === -1) return "not_found";
      items.splice(index, 1);
      return "deleted";
    },
    async movements() {
      return [];
    },
    async applyMovement(companyId, movement) {
      const item = find(companyId, movement.itemId);
      if (item === undefined) return { status: "not_found" };
      const next = item.quantityOnHand + movement.quantityDelta;
      if (next < 0) return { status: "insufficient", onHand: item.quantityOnHand };
      item.quantityOnHand = next;
      return { status: "ok", item: { ...item }, movement: { ...movement, id: "move-1" } };
    },
  };

  const entitlements: EntitlementRepo = {
    async read(companyId) {
      const plan = plans.get(companyId);
      if (plan === undefined) return null;
      return {
        status: plan.status,
        trialEndsAt: null,
        currentPeriodEnd: new Date("2027-01-01T00:00:00.000Z"),
        expiredAt: null,
        plan: {
          code: "BASIC",
          name: "Basic",
          includesGps: false,
          includesRouting: false,
          includesAnalytics: false,
          includesInventory: false,
          includesApiAccess: false,
          includesTelegram: false,
          includesSms: false,
        },
        addOns: plan.addOns.map((code) => ({ code, activatedAt: new Date(0), expiresAt: null })),
      };
    },
  };

  const gate = { entitlements, now: world.deps.now };
  const deps = {
    ...world.deps,
    inventory,
    entitlements,
    hasFeature: (companyId: string, feature: "inventory") => hasFeature(gate, companyId, feature),
  };
  const routing = {
    ...world.deps,
    provider: createStubRoutingProvider(),
    hasRouting: (companyId: string) => hasFeature(gate, companyId, "routing"),
  };

  const a = await world.makeCompany("A", "+998901110001");
  const b = await world.makeCompany("B", "+998902220001");
  for (const company of [a, b]) plans.set(company.companyId, { status: "ACTIVE", addOns: ["INVENTORY"] });

  const send = (method: string, cookie: string, path: string, body?: unknown) =>
    jsonRequest(method, path, { cookie, body });
  const api = {
    list: (cookie: string) => handleListItems(send("GET", cookie, "/api/inventory"), deps),
    get: (cookie: string, id: string) => handleGetItem(send("GET", cookie, `/api/inventory/${id}`), deps, id),
    create: (cookie: string) => handleCreateItem(send("POST", cookie, "/api/inventory", ITEM), deps),
    update: (cookie: string, id: string) =>
      handleUpdateItem(send("PATCH", cookie, `/api/inventory/${id}`, { name: "X" }), deps, id),
    remove: (cookie: string, id: string) =>
      handleDeleteItem(send("DELETE", cookie, `/api/inventory/${id}`), deps, id),
    move: (cookie: string, id: string, type: "IN" | "OUT", quantity: number) =>
      handleCreateMovement(
        send("POST", cookie, `/api/inventory/${id}/movements`, { type, quantity }),
        deps,
        id,
      ),
    route: (cookie: string, body: unknown = ROUTE) =>
      handleOptimizeRoute(send("POST", cookie, "/api/routing/optimize", body), routing),
  };
  return { world, a, b, items, plans, api };
}

describe("inventory handlers", () => {
  it("keeps company A from reading or writing company B", async () => {
    const t = await setup();
    expect((await t.api.create(t.b.cookie)).status).toBe(201);
    const responses = [
      await t.api.get(t.a.cookie, "item-1"),
      await t.api.update(t.a.cookie, "item-1"),
      await t.api.remove(t.a.cookie, "item-1"),
      await t.api.move(t.a.cookie, "item-1", "IN", 5),
    ];
    expect(responses.map((response) => response.status)).toEqual([404, 404, 404, 404]);
    expect(await bodyOf(await t.api.list(t.a.cookie))).toMatchObject({ total: 0 });
    expect(t.items[0]).toMatchObject({ name: "Motor moyi", quantityOnHand: 0 });
  });

  it("enforces the permission matrix", async () => {
    const t = await setup();
    const staff = await t.world.login(t.a.companyId, "STAFF", "+998901110002");
    const dispatcher = await t.world.login(t.a.companyId, "DISPATCHER", "+998901110003");
    expect((await t.api.list(staff.cookie)).status).toBe(200);
    expect((await t.api.create(staff.cookie)).status).toBe(403);
    expect((await t.api.list(dispatcher.cookie)).status).toBe(403);
    expect(t.items).toHaveLength(0);
  });

  it("answers 409 instead of going below zero", async () => {
    const t = await setup();
    await t.api.create(t.a.cookie);
    expect((await t.api.move(t.a.cookie, "item-1", "IN", 2)).status).toBe(201);
    const refused = await t.api.move(t.a.cookie, "item-1", "OUT", 3);
    expect(refused.status).toBe(409);
    expect(await bodyOf(refused)).toMatchObject({ error: { code: "INSUFFICIENT_STOCK", onHand: 2 } });
    expect(t.items[0]?.quantityOnHand).toBe(2);
  });

  it("needs the add-on and blocks writes of an expired company", async () => {
    const t = await setup();
    t.plans.set(t.a.companyId, { status: "ACTIVE", addOns: [] });
    expect((await t.api.list(t.a.cookie)).status).toBe(403);
    expect((await t.api.create(t.a.cookie)).status).toBe(403);
    t.plans.set(t.a.companyId, { status: "EXPIRED", addOns: ["INVENTORY"] });
    expect((await t.api.create(t.a.cookie)).status).toBe(402);
    expect((await t.api.list(t.a.cookie)).status).toBe(403);
    expect(t.items).toHaveLength(0);
  });
});

describe("route planner handler", () => {
  it("uses the add-on and permissions of the session's company only", async () => {
    const t = await setup();
    t.plans.set(t.a.companyId, { status: "ACTIVE", addOns: ["ROUTING"] });
    const staff = await t.world.login(t.a.companyId, "STAFF", "+998901110002");

    const ok = await t.api.route(t.a.cookie);
    expect(ok.status).toBe(200);
    expect(await bodyOf(ok)).toMatchObject({ provider: "stub", route: { order: ["a"], totalMeters: 144_553 } });
    expect((await t.api.route(t.b.cookie)).status).toBe(403);
    expect((await t.api.route(t.b.cookie, { ...ROUTE, companyId: t.a.companyId })).status).toBe(400);
    expect((await t.api.route(staff.cookie)).status).toBe(403);
  });
});