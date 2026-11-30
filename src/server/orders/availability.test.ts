import type { OrderStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { day, createOrdersWorld } from "../../../tests/helpers/orders";
import { conflictsFor, listFree, occupiedInterval, windowsOverlap } from "./availability";
import type { TripRecord } from "./ports";

const w = (startHour: number, endHour: number) => ({ start: day(0, startHour), end: day(0, endHour) });

describe("windowsOverlap", () => {
  it.each([
    [w(8, 12), w(10, 14), true],
    [w(8, 12), w(9, 11), true],
    [w(8, 12), w(12, 14), false],
    [w(8, 12), w(6, 8), false],
    [w(8, 12), w(11, 13), true],
    [w(8, 12), w(0, 24), true],
  ])("%j and %j overlap: %s", (a, b, expected) => {
    expect(windowsOverlap(a, b)).toBe(expected);
    expect(windowsOverlap(b, a)).toBe(expected);
  });

  it("treats a zero-length window as a point: start inclusive, end exclusive", () => {
    expect(windowsOverlap(w(8, 12), w(8, 8))).toBe(true);
    expect(windowsOverlap(w(8, 12), w(10, 10))).toBe(true);
    expect(windowsOverlap(w(8, 12), w(12, 12))).toBe(false);
    expect(windowsOverlap(w(8, 12), w(7, 7))).toBe(false);
  });
});

describe("occupiedInterval and conflictsFor", () => {
  const trip = (status: OrderStatus, vehicleId: string | null, driverId: string | null, id = "t1"): TripRecord => ({
    id, number: id, status, vehicleId, driverId, plannedPickupAt: day(0, 8), plannedDeliveryAt: day(0, 12), originCity: "A", destinationCity: "B",
  });

  it("extends a loading or running trip to now once it overruns, and no other trip", () => {
    expect(occupiedInterval(trip("IN_TRANSIT", "v", "d"), day(0, 15)).end).toEqual(new Date(day(0, 15).getTime() + 1));
    expect(occupiedInterval(trip("IN_TRANSIT", "v", "d"), day(0, 10)).end).toEqual(day(0, 12));
    expect(occupiedInterval(trip("ASSIGNED", "v", "d"), day(0, 15)).end).toEqual(day(0, 12));
  });

  it("reports a vehicle and a driver conflict separately and ignores trips that no longer hold resources", () => {
    const trips = [trip("ASSIGNED", "v1", "d1", "a"), trip("DELIVERED", "v1", "d1", "b"), trip("CANCELLED", "v1", "d1", "c"), trip("NEW", "v1", "d1", "d")];
    const conflicts = conflictsFor(trips, { vehicleId: "v1", driverId: "d1" }, w(10, 14), day(0, 0));
    expect(conflicts.map((c) => `${c.orderId}:${c.resource}`)).toEqual(["a:vehicle", "a:driver"]);
    expect(conflictsFor(trips, { vehicleId: "v2", driverId: "d2" }, w(10, 14), day(0, 0))).toEqual([]);
    expect(conflictsFor(trips, { vehicleId: "v1", driverId: "d1" }, w(12, 14), day(0, 0))).toEqual([]);
  });
});

describe("listFree", () => {
  async function setup() {
    const ow = await createOrdersWorld();
    const a = await ow.setup("A", "+998900000001");
    const b = await ow.setup("B", "+998900000002");
    return { ow, a, b };
  }

  it("lists everything as free when nothing runs, and only this company's resources", async () => {
    const { ow, a, b } = await setup();
    ow.cw.dw.addVehicle(b.companyId, b.ids.kindId("TRUCK"), "99Z999ZZ");
    const free = await listFree(ow.deps, a.companyId, null);
    expect(free.vehicles.map((v) => v.plate).sort()).toEqual(["01A111AA", "01B222BB"]);
    expect(free.drivers).toHaveLength(1);
  });

  it("removes busy vehicles and drivers for a window and for 'now', and skips archived ones", async () => {
    const { ow, a } = await setup();
    ow.insert(a, { status: "ASSIGNED", vehicleId: a.truckId, driverId: a.driverId, pickup: day(0, 8), delivery: day(0, 12) });
    ow.cw.dw.addVehicle(a.companyId, a.ids.kindId("TRUCK"), "01C333CC", { isActive: false });

    expect((await listFree(ow.deps, a.companyId, { start: day(0, 10), end: day(0, 14) })).vehicles.map((v) => v.plate)).toEqual(["01B222BB"]);
    expect((await listFree(ow.deps, a.companyId, { start: day(0, 12), end: day(0, 14) })).vehicles).toHaveLength(2);
    expect((await listFree(ow.deps, a.companyId, { start: day(0, 10), end: day(0, 14) })).drivers).toEqual([]);

    ow.clock.value = day(0, 10).getTime();
    expect((await listFree(ow.deps, a.companyId, null)).vehicles.map((v) => v.plate)).toEqual(["01B222BB"]);
    ow.clock.value = day(0, 12).getTime();
    expect((await listFree(ow.deps, a.companyId, null)).vehicles).toHaveLength(2);
  });

  it("keeps a running trip busy past its planned end, but frees finished and cancelled ones", async () => {
    const { ow, a } = await setup();
    ow.insert(a, { status: "IN_TRANSIT", vehicleId: a.truckId, driverId: a.driverId, pickup: day(-2, 8), delivery: day(-1, 8) });
    ow.insert(a, { status: "DELIVERED", vehicleId: a.tankerId, driverId: null, pickup: day(0, 8), delivery: day(0, 18) });
    ow.clock.value = day(0, 12).getTime();
    expect((await listFree(ow.deps, a.companyId, null)).vehicles.map((v) => v.plate)).toEqual(["01B222BB"]);
  });

  it("ignores the order's own trip when asked to", async () => {
    const { ow, a } = await setup();
    const id = ow.insert(a, { status: "ASSIGNED", vehicleId: a.truckId, driverId: a.driverId });
    const window = { start: day(1, 8), end: day(2, 8) };
    expect((await listFree(ow.deps, a.companyId, window)).vehicles).toHaveLength(1);
    expect((await listFree(ow.deps, a.companyId, window, id)).vehicles).toHaveLength(2);
  });
});