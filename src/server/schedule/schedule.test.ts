import { describe, expect, it } from "vitest";
import { TENANT_ROLES, isDefaultAllowed } from "@/server/permissions/defaults";
import { json } from "../../../tests/helpers/domain";
import { day, iso, createOrdersWorld } from "../../../tests/helpers/orders";
import { getSchedule } from "./service";

interface ScheduleJson {
  conflictCount: number;
  vehicles: Array<{ id: string; label: string; lanes: number; conflicts: number; trips: Array<{ id: string; conflict: boolean; overdue: boolean; lane: number; status: string }> }>;
  drivers: Array<{ id: string; label: string; trips: Array<{ id: string; conflict: boolean }> }>;
}

async function setup() {
  const ow = await createOrdersWorld();
  const a = await ow.setup("A", "+998900000001");
  const b = await ow.setup("B", "+998900000002");
  return { ow, a, b };
}
const week = `?from=${iso(0)}&days=7`;

describe("schedule", () => {
  it("lists trips per vehicle and per driver inside the range, without cancelled trips", async () => {
    const { ow, a } = await setup();
    const inside = ow.insert(a, { status: "ASSIGNED", vehicleId: a.truckId, driverId: a.driverId, pickup: day(1, 8), delivery: day(2, 8) });
    ow.insert(a, { status: "CANCELLED", vehicleId: a.truckId, driverId: a.driverId, pickup: day(1, 8), delivery: day(2, 8) });
    ow.insert(a, { status: "ASSIGNED", vehicleId: a.truckId, driverId: a.driverId, pickup: day(20, 8), delivery: day(21, 8) });
    ow.insert(a, { status: "NEW", vehicleId: null, driverId: null });
    const body = await json<ScheduleJson>(await ow.call("GET", `/api/schedule${week}`, { cookie: a.cookie }));
    expect(body.vehicles.find((v) => v.id === a.truckId)?.trips.map((t) => t.id)).toEqual([inside]);
    expect(body.vehicles.find((v) => v.id === a.tankerId)?.trips).toEqual([]);
    expect(body.drivers.map((d) => d.trips.map((t) => t.id))).toEqual([[inside]]);
    expect(body.conflictCount).toBe(0);
  });

  it("includes trips that start before the range but end inside it", async () => {
    const { ow, a } = await setup();
    const id = ow.insert(a, { status: "ASSIGNED", vehicleId: a.truckId, driverId: a.driverId, pickup: day(-2, 8), delivery: day(0, 8) });
    const body = await json<ScheduleJson>(await ow.call("GET", `/api/schedule${week}`, { cookie: a.cookie }));
    expect(body.vehicles.find((v) => v.id === a.truckId)?.trips.map((t) => t.id)).toEqual([id]);
  });

  it("highlights conflicts when a running trip overruns into the next one, and flags it overdue", async () => {
    const { ow, a } = await setup();
    const first = ow.insert(a, { status: "IN_TRANSIT", vehicleId: a.truckId, driverId: a.driverId, pickup: day(1, 8), delivery: day(1, 12) });
    const next = ow.insert(a, { status: "ASSIGNED", vehicleId: a.truckId, driverId: a.driverId, pickup: day(1, 14), delivery: day(2, 8) });
    ow.clock.value = day(1, 15).getTime();
    const body = await json<ScheduleJson>(await ow.call("GET", `/api/schedule${week}`, { cookie: a.cookie }));
    const row = body.vehicles.find((v) => v.id === a.truckId);
    expect(row?.conflicts).toBe(1);
    expect(row?.trips.map((t) => [t.id, t.conflict, t.overdue, t.lane])).toEqual([[first, true, true, 0], [next, true, false, 1]]);
    expect(row?.lanes).toBe(2);
    expect(body.drivers[0]?.trips.every((t) => t.conflict)).toBe(true);
    expect(body.conflictCount).toBe(2);
  });

  it("does not flag back-to-back, sequential or finished trips, and reuses a lane for them", async () => {
    const { ow, a } = await setup();
    ow.insert(a, { status: "ASSIGNED", vehicleId: a.truckId, driverId: null, pickup: day(1, 8), delivery: day(1, 12) });
    ow.insert(a, { status: "ASSIGNED", vehicleId: a.truckId, driverId: null, pickup: day(1, 12), delivery: day(2, 8) });
    ow.insert(a, { status: "DELIVERED", vehicleId: a.truckId, driverId: null, pickup: day(1, 9), delivery: day(1, 11) });
    const row = (await json<ScheduleJson>(await ow.call("GET", `/api/schedule${week}`, { cookie: a.cookie }))).vehicles.find((v) => v.id === a.truckId);
    expect(row?.conflicts).toBe(0);
    expect(row?.trips.some((t) => t.conflict)).toBe(false);
    expect(row?.lanes).toBe(2);
  });

  it("validates the range and defaults to a week starting today", async () => {
    const { ow, a } = await setup();
    for (const query of ["?days=0", "?days=32", "?days=abc", "?from=nope"]) expect((await ow.call("GET", `/api/schedule${query}`, { cookie: a.cookie })).status).toBe(400);
    expect((await ow.call("GET", "/api/schedule", { cookie: a.cookie })).status).toBe(200);
  });

  it.each(TENANT_ROLES)("%s needs SCHEDULE VIEW", async (role) => {
    const { ow, a } = await setup();
    const index = TENANT_ROLES.indexOf(role);
    const cookie = role === "OWNER" ? a.cookie : (await ow.login(a.companyId, role, `+99890500000${index}`)).cookie;
    expect((await ow.call("GET", `/api/schedule${week}`, { cookie })).status).toBe(isDefaultAllowed(role, "SCHEDULE", "VIEW") ? 200 : 403);
  });

  it("shows a driver only their own trips, their own row and the vehicles those trips use", async () => {
    const { ow, a } = await setup();
    const login = await ow.login(a.companyId, "DRIVER", "+998900000020");
    const mine = ow.cw.dw.addDriver(a.companyId, "My Driver", "+998901110020", { userId: login.userId });
    const own = ow.insert(a, { status: "ASSIGNED", vehicleId: a.tankerId, driverId: mine.id, pickup: day(1, 8), delivery: day(2, 8) });
    ow.insert(a, { status: "ASSIGNED", vehicleId: a.truckId, driverId: a.driverId, pickup: day(1, 8), delivery: day(2, 8) });
    const body = await json<ScheduleJson>(await ow.call("GET", `/api/schedule${week}`, { cookie: login.cookie }));
    expect(body.drivers.map((d) => d.id)).toEqual([mine.id]);
    expect(body.vehicles.map((v) => v.id)).toEqual([a.tankerId]);
    expect(body.vehicles[0]?.trips.map((t) => t.id)).toEqual([own]);
  });

  it("company A cannot see company B's trips or resources", async () => {
    const { ow, a, b } = await setup();
    const secret = ow.insert(b, { status: "ASSIGNED", vehicleId: b.truckId, driverId: b.driverId, pickup: day(1, 8), delivery: day(2, 8) });
    const body = await json<ScheduleJson>(await ow.call("GET", `/api/schedule${week}`, { cookie: a.cookie }));
    expect(JSON.stringify(body)).not.toContain(secret);
    expect(body.vehicles.map((v) => v.id).sort()).toEqual([a.truckId, a.tankerId].sort());
    const direct = await getSchedule(ow.deps, { companyId: a.companyId, userId: a.ownerId, role: "OWNER", driverId: null }, { from: day(0), days: 7 });
    expect(direct.drivers.map((d) => d.id)).toEqual([a.driverId]);
  });
});