import type { DocumentMode } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { TENANT_ROLES, isDefaultAllowed } from "@/server/permissions/defaults";
import { day, iso, createOrdersWorld, type OrderJson, type OrdersWorld, type Setup } from "../../../tests/helpers/orders";
import { json } from "../../../tests/helpers/domain";

interface ErrorJson {
  error: {
    code: string;
    conflicts?: Array<{ number: string; resource: string }>;
    check?: { cargo: { allowed: boolean | null }; vehicle: { blocking: Array<{ code: string }>; warnings: Array<{ code: string }> } | null; driver: { blocking: Array<{ code: string }> } | null };
  };
}

async function setup() {
  const ow = await createOrdersWorld();
  const a = await ow.setup("A", "+998900000001");
  const b = await ow.setup("B", "+998900000002");
  return { ow, a, b };
}
const assign = (ow: OrdersWorld, s: Setup, orderId: string, body: Record<string, unknown>, cookie = s.cookie) =>
  ow.call("POST", `/api/orders/${orderId}/assign`, { cookie, body });
const pair = (s: Setup) => ({ vehicleId: s.truckId, driverId: s.driverId });

describe("assignment", () => {
  it("assigns a vehicle and a driver, moves NEW to ASSIGNED and writes both events", async () => {
    const { ow, a } = await setup();
    const order = await ow.create(a);
    const response = await assign(ow, a, order.id, pair(a));
    expect(response.status).toBe(200);
    expect((await json<{ order: OrderJson }>(response)).order).toMatchObject({ status: "ASSIGNED", vehicleId: a.truckId, driverId: a.driverId });
    expect(ow.events(order.id).map((e) => `${e.type}:${e.fromStatus ?? ""}>${e.toStatus ?? ""}`)).toEqual(["CREATED:>NEW", "ASSIGNMENT:>", "STATUS_CHANGE:NEW>ASSIGNED"]);
    expect(ow.events(order.id)[1]?.note).toBe("01A111AA · Driver One");
  });

  it("can replace the pair of an ASSIGNED order, ignoring its own trip, but not once loading has started", async () => {
    const { ow, a } = await setup();
    const order = await ow.create(a, { cargoCategoryId: a.ids.categoryId("OTHER") });
    await assign(ow, a, order.id, pair(a));
    expect((await assign(ow, a, order.id, { vehicleId: a.tankerId, driverId: a.driverId })).status).toBe(200);
    expect((await assign(ow, a, order.id, pair(a))).status).toBe(200);
    await ow.call("PATCH", `/api/orders/${order.id}/status`, { cookie: a.cookie, body: { status: "LOADING" } });
    const late = await assign(ow, a, order.id, pair(a));
    expect(late.status).toBe(409);
    expect((await json<ErrorJson>(late)).error.code).toBe("ORDER_NOT_ASSIGNABLE");
  });

  it("requires both ids and rejects extra keys", async () => {
    const { ow, a } = await setup();
    const order = await ow.create(a);
    for (const body of [{}, { vehicleId: a.truckId }, { ...pair(a), companyId: "x" }, { vehicleId: "a b", driverId: a.driverId }]) {
      expect((await assign(ow, a, order.id, body)).status).toBe(400);
    }
  });
});

describe("cargo compatibility", () => {
  it("rejects fuel on a truck with 409 and the reasons, and accepts it on a tanker", async () => {
    const { ow, a } = await setup();
    const order = await ow.create(a, { cargoCategoryId: a.ids.categoryId("FUEL") });
    const rejected = await assign(ow, a, order.id, pair(a));
    expect(rejected.status).toBe(409);
    const { error } = await json<ErrorJson>(rejected);
    expect(error.code).toBe("CARGO_VEHICLE_INCOMPATIBLE");
    expect(error.check?.cargo.allowed).toBe(false);
    expect(ow.events(order.id)).toHaveLength(1);
    expect((await assign(ow, a, order.id, { vehicleId: a.tankerId, driverId: a.driverId })).status).toBe(200);
  });

  it("lets an unrestricted category go on any vehicle", async () => {
    const { ow, a } = await setup();
    const order = await ow.create(a, { cargoCategoryId: a.ids.categoryId("OTHER") });
    expect((await assign(ow, a, order.id, pair(a))).status).toBe(200);
  });
});

describe("document modes", () => {
  async function withExpiredRegistration(mode: DocumentMode) {
    const { ow, a } = await setup();
    ow.cw.setPolicy(a.companyId, { mode });
    const vehicle = ow.cw.dw.addVehicle(a.companyId, a.ids.kindId("TRUCK"), "01C333CC");
    ow.cw.addDoc(a.companyId, { subject: "vehicle", ownerId: vehicle.id, type: "VEHICLE_REGISTRATION", expiresAt: day(-3) });
    ow.cw.addDoc(a.companyId, { subject: "vehicle", ownerId: vehicle.id, type: "INSURANCE", expiresAt: day(300) });
    const order = await ow.create(a);
    return { ow, a, order, vehicleId: vehicle.id };
  }

  it.each([["WARN_ONLY", 200], ["BLOCK_EXPIRED", 409], ["STRICT", 409]] as const)("%s with an expired registration gives %i", async (mode, status) => {
    const { ow, a, order, vehicleId } = await withExpiredRegistration(mode);
    const response = await assign(ow, a, order.id, { vehicleId, driverId: a.driverId });
    expect(response.status).toBe(status);
    if (status === 409) {
      const { error } = await json<ErrorJson>(response);
      expect(error.code).toBe("DOCUMENTS_BLOCKED");
      expect(error.check?.vehicle?.blocking.map((i) => i.code)).toEqual(["EXPIRED"]);
      expect(ow.allOrders(a.companyId).find((o) => o.id === order.id)?.status).toBe("NEW");
    }
  });

  it.each([["BLOCK_EXPIRED", 200], ["STRICT", 409]] as const)("%s with a missing insurance gives %i", async (mode, status) => {
    const { ow, a } = await setup();
    ow.cw.setPolicy(a.companyId, { mode });
    const vehicle = ow.cw.dw.addVehicle(a.companyId, a.ids.kindId("TRUCK"), "01C333CC");
    ow.cw.addDoc(a.companyId, { subject: "vehicle", ownerId: vehicle.id, type: "VEHICLE_REGISTRATION", expiresAt: day(300) });
    const order = await ow.create(a);
    expect((await assign(ow, a, order.id, { vehicleId: vehicle.id, driverId: a.driverId })).status).toBe(status);
  });
});

describe("overlapping trips", () => {
  it("never puts a vehicle on two overlapping trips, and reports which trip is in the way", async () => {
    const { ow, a } = await setup();
    const first = await ow.create(a);
    const second = await ow.create(a, { plannedPickupAt: iso(1, 20), plannedDeliveryAt: iso(3, 8) });
    expect((await assign(ow, a, first.id, pair(a))).status).toBe(200);
    const clash = await assign(ow, a, second.id, { vehicleId: a.truckId, driverId: a.driverId });
    expect(clash.status).toBe(409);
    const { error } = await json<ErrorJson>(clash);
    expect(error.code).toBe("SCHEDULE_CONFLICT");
    expect(error.conflicts?.map((c) => `${c.number}:${c.resource}`).sort()).toEqual([`${first.number}:driver`, `${first.number}:vehicle`]);
  });
  it("also protects the driver on a different vehicle", async () => {
    const { ow, a } = await setup();
    const other = a.ids.categoryId("OTHER");
    const first = await ow.create(a, { cargoCategoryId: other });
    const second = await ow.create(a, { cargoCategoryId: other, plannedPickupAt: iso(1, 20), plannedDeliveryAt: iso(3, 8) });
    await assign(ow, a, first.id, pair(a));
    const clash = await assign(ow, a, second.id, { vehicleId: a.tankerId, driverId: a.driverId });
    expect((await json<ErrorJson>(clash)).error.conflicts?.map((c) => c.resource)).toEqual(["driver"]);
  });

  it("allows back-to-back trips and trips on other days", async () => {
    const { ow, a } = await setup();
    const first = await ow.create(a);
    const touching = await ow.create(a, { plannedPickupAt: first.plannedDeliveryAt, plannedDeliveryAt: iso(3, 8) });
    const later = await ow.create(a, { plannedPickupAt: iso(5, 8), plannedDeliveryAt: iso(6, 8) });
    for (const order of [first, touching, later]) expect((await assign(ow, a, order.id, pair(a))).status, order.number).toBe(200);
  });

  it("does not count finished or cancelled trips, nor another company's trips", async () => {
    const { ow, a, b } = await setup();
    ow.insert(a, { status: "DELIVERED", vehicleId: a.truckId, driverId: a.driverId });
    ow.insert(a, { status: "CANCELLED", vehicleId: a.truckId, driverId: a.driverId });
    ow.insert(b, { status: "ASSIGNED", vehicleId: b.truckId, driverId: b.driverId });
    expect((await assign(ow, a, (await ow.create(a)).id, pair(a))).status).toBe(200);
  });

  it("lets exactly one of two parallel dispatchers win", async () => {
    const { ow, a } = await setup();
    const orders = await Promise.all([ow.create(a), ow.create(a), ow.create(a), ow.create(a)]);
    const results = await Promise.all(orders.map((order) => assign(ow, a, order.id, pair(a))));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
    expect(ow.allOrders(a.companyId).filter((o) => o.status === "ASSIGNED")).toHaveLength(1);
  });
});

describe("permissions and tenant isolation", () => {
  it.each(TENANT_ROLES)("%s may assign only with ORDERS EDIT, and a driver never", async (role) => {
    const { ow, a } = await setup();
    const order = await ow.create(a);
    const index = TENANT_ROLES.indexOf(role);
    const cookie = role === "OWNER" ? a.cookie : (await ow.login(a.companyId, role, `+99890300000${index}`)).cookie;
    const expected = role !== "DRIVER" && isDefaultAllowed(role, "ORDERS", "EDIT") ? 200 : 403;
    expect((await assign(ow, a, order.id, pair(a), cookie)).status).toBe(expected);
  });

  it("answers 401 without a session", async () => {
    const { ow, a } = await setup();
    const order = await ow.create(a);
    expect((await ow.call("POST", `/api/orders/${order.id}/assign`, { body: pair(a) })).status).toBe(401);
  });

  it("company A cannot assign company B's order, nor B's vehicles to its own", async () => {
    const { ow, a, b } = await setup();
    const aOrder = await ow.create(a);
    const bOrder = await ow.create(b);
    expect((await assign(ow, b, aOrder.id, pair(b))).status).toBe(404);
    expect((await assign(ow, a, bOrder.id, pair(a))).status).toBe(404);
    for (const body of [{ vehicleId: b.truckId, driverId: a.driverId }, { vehicleId: a.truckId, driverId: b.driverId }]) {
      expect((await assign(ow, a, aOrder.id, body)).status).toBe(404);
    }
    expect(ow.allOrders(a.companyId).find((o) => o.id === aOrder.id)?.status).toBe("NEW");
  });
});