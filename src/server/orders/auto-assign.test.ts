import { describe, expect, it } from "vitest";
import { day, iso, createOrdersWorld, type OrdersWorld, type Setup } from "../../../tests/helpers/orders";
import { json } from "../../../tests/helpers/domain";
import { suggestAssignment } from "./auto-assign";

async function setup() {
  const ow = await createOrdersWorld();
  const a = await ow.setup("A", "+998900000001");
  const b = await ow.setup("B", "+998900000002");
  return { ow, a, b };
}
const addTruck = (ow: OrdersWorld, s: Setup, plate: string, capacityKg: number, docs = true) => {
  const vehicle = ow.cw.dw.addVehicle(s.companyId, s.ids.kindId("TRUCK"), plate, { capacityKg });
  if (docs) for (const type of ["VEHICLE_REGISTRATION", "INSURANCE"] as const) ow.cw.addDoc(s.companyId, { subject: "vehicle", ownerId: vehicle.id, type, expiresAt: day(300) });
  return vehicle;
};

describe("suggestAssignment", () => {
  it("proposes the smallest vehicle that fits, then larger ones, with the free driver", async () => {
    const { ow, a } = await setup();
    addTruck(ow, a, "01D444DD", 12_000);
    addTruck(ow, a, "01E555EE", 15_000);
    const order = await ow.create(a, { weightKg: 11_000 });
    const suggestion = await suggestAssignment(ow.deps, a.companyId, order.id);
    expect(suggestion.vehicles.map((v) => v.label)).toEqual(["01D444DD", "01E555EE", "01A111AA"]);
    expect(suggestion.drivers.map((d) => d.label)).toEqual(["Driver One"]);
  });

  it("skips vehicles that are too small, busy, incompatible or archived", async () => {
    const { ow, a } = await setup();
    addTruck(ow, a, "01D444DD", 5_000);
    ow.cw.dw.addVehicle(a.companyId, a.ids.kindId("TRUCK"), "01F666FF", { isActive: false });
    ow.insert(a, { status: "ASSIGNED", vehicleId: a.truckId, driverId: null });
    const order = await ow.create(a, { weightKg: 10_000 });
    expect((await suggestAssignment(ow.deps, a.companyId, order.id)).vehicles).toEqual([]);

    const fuel = await ow.create(a, { cargoCategoryId: a.ids.categoryId("FUEL"), weightKg: 10_000 });
    expect((await suggestAssignment(ow.deps, a.companyId, fuel.id)).vehicles.map((v) => v.label)).toEqual(["01B222BB"]);
  });

  it("skips vehicles and drivers whose documents block the assignment, and counts warnings", async () => {
    const { ow, a } = await setup();
    ow.cw.setPolicy(a.companyId, { mode: "STRICT" });
    addTruck(ow, a, "01D444DD", 12_000, false);
    const noExpiryDriver = ow.cw.dw.addDriver(a.companyId, "Aaron No Licence", "+998901110002");
    const soonDriver = ow.cw.dw.addDriver(a.companyId, "Bobur Soon", "+998901110003", { licenseExpiresAt: day(10) });
    const order = await ow.create(a, { weightKg: 11_000 });
    const suggestion = await suggestAssignment(ow.deps, a.companyId, order.id);
    expect(suggestion.vehicles.map((v) => v.label)).toEqual(["01A111AA"]);
    expect(suggestion.drivers.map((d) => d.label)).toEqual(["Bobur Soon", "Driver One"]);
    expect(suggestion.drivers[0]?.warnings).toBe(1);
    expect(noExpiryDriver.id).not.toBe(soonDriver.id);
  });

  it("ignores the order's own trip and refuses orders that cannot be assigned", async () => {
    const { ow, a } = await setup();
    const order = await ow.create(a);
    await ow.call("POST", `/api/orders/${order.id}/assign`, { cookie: a.cookie, body: { vehicleId: a.truckId, driverId: a.driverId } });
    expect((await suggestAssignment(ow.deps, a.companyId, order.id)).vehicles.map((v) => v.label)).toContain("01A111AA");
    const delivered = ow.insert(a, { status: "DELIVERED" });
    await expect(suggestAssignment(ow.deps, a.companyId, delivered)).rejects.toMatchObject({ status: 409, code: "ORDER_NOT_ASSIGNABLE" });
  });

  it("is served by the API for dispatchers only and never leaks across companies", async () => {
    const { ow, a, b } = await setup();
    const order = await ow.create(a);
    const response = await ow.call("GET", `/api/orders/${order.id}/assign`, { cookie: a.cookie });
    expect(response.status).toBe(200);
    expect((await json<{ suggestion: { window: { start: string }; vehicles: unknown[] } }>(response)).suggestion.window.start).toBe(iso(1, 8));
    expect((await ow.call("GET", `/api/orders/${order.id}/assign`, { cookie: b.cookie })).status).toBe(404);
    const staff = await ow.login(a.companyId, "STAFF", "+998900000010");
    expect((await ow.call("GET", `/api/orders/${order.id}/assign`, { cookie: staff.cookie })).status).toBe(403);
    expect((await ow.call("GET", `/api/orders/${order.id}/assign`)).status).toBe(401);
  });
});

describe("availability API", () => {
  it("lists free resources for a window or now, and rejects a bad window", async () => {
    const { ow, a, b } = await setup();
    ow.insert(a, { status: "ASSIGNED", vehicleId: a.truckId, driverId: a.driverId, pickup: day(1, 8), delivery: day(2, 8) });
    const busy = await ow.call("GET", `/api/orders/availability?from=${iso(1, 10)}&to=${iso(1, 12)}`, { cookie: a.cookie });
    const body = await json<{ vehicles: Array<{ plate: string }>; drivers: unknown[] }>(busy);
    expect(body.vehicles.map((v) => v.plate)).toEqual(["01B222BB"]);
    expect(body.drivers).toEqual([]);
    expect((await json<{ vehicles: unknown[] }>(await ow.call("GET", "/api/orders/availability", { cookie: a.cookie }))).vehicles).toHaveLength(2);
    expect((await ow.call("GET", `/api/orders/availability?from=${iso(2)}&to=${iso(1)}`, { cookie: a.cookie })).status).toBe(400);
    expect((await json<{ vehicles: unknown[] }>(await ow.call("GET", "/api/orders/availability", { cookie: b.cookie }))).vehicles).toHaveLength(2);
  });
});