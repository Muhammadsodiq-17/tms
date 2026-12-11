import type { SubscriptionStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  handleCreateFuel,
  handleDeleteFuel,
  handleListFuel,
  handleUpdateFuelSettings,
} from "@/server/fuel/handlers";
import type { FuelEntry, FuelRepo } from "@/server/fuel/ports";
import {
  handleClearReminder,
  handleCreateMaintenance,
  handleDeleteMaintenance,
  handleListMaintenance,
} from "@/server/maintenance/handlers";
import type { MaintenanceEntry, MaintenanceRepo } from "@/server/maintenance/ports";
import type { EntitlementRecord } from "@/server/plans/ports";
import { createDomainWorld } from "../../../tests/helpers/domain";
import { bodyOf, jsonRequest } from "../../../tests/helpers/memory";

const FUEL = { liters: "100", total: "1000000", currency: "UZS", filledAt: "2026-11-20", odometerKm: 1000 };
const SERVICE = { type: "OIL", performedAt: "2026-11-20", currency: "UZS", cost: "1000", nextDueAt: "2027-05-20" };

function subscription(status: SubscriptionStatus): EntitlementRecord {
  return {
    status,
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
    addOns: [],
  };
}

async function setup() {
  const world = createDomainWorld();
  const fuelRows: Array<FuelEntry & { companyId: string }> = [];
  const serviceRows: Array<MaintenanceEntry & { companyId: string }> = [];
  const assigned = new Map<string, string>();
  const percents = new Map<string, number>();
  const statuses = new Map<string, SubscriptionStatus>();
  const same = (companyId: string, vehicleId: string, id: string) => (row: { companyId: string; vehicleId: string; id: string }) =>
    row.companyId === companyId && row.vehicleId === vehicleId && row.id === id;

  const fuel: FuelRepo = {
    async listByVehicle(companyId, vehicleId) {
      return fuelRows.filter((row) => row.companyId === companyId && row.vehicleId === vehicleId);
    },
    async create(companyId, input) {
      const row = { ...input, companyId, id: `log-${fuelRows.length + 1}`, createdAt: new Date() };
      fuelRows.push(row);
      return row;
    },
    async delete(companyId, vehicleId, id) {
      const index = fuelRows.findIndex(same(companyId, vehicleId, id));
      if (index === -1) return false;
      fuelRows.splice(index, 1);
      return true;
    },
    async activeAssignments(_companyId, driverId) {
      const vehicleId = assigned.get(driverId);
      return vehicleId === undefined ? [] : [{ vehicleId, orderId: "order-1" }];
    },
    async anomalyPercent(companyId) {
      return percents.get(companyId) ?? 20;
    },
    async setAnomalyPercent(companyId, percent) {
      percents.set(companyId, percent);
    },
  };

  const maintenance: MaintenanceRepo = {
    async listByVehicle(companyId, vehicleId) {
      return serviceRows.filter((row) => row.companyId === companyId && row.vehicleId === vehicleId);
    },
    async create(companyId, input) {
      const { expenseCategory: _category, ...fields } = input;
      const row = { ...fields, companyId, id: `rec-${serviceRows.length + 1}`, createdAt: new Date() };
      serviceRows.push(row);
      return row;
    },
    async clearNextDue(companyId, vehicleId, id) {
      const row = serviceRows.find(same(companyId, vehicleId, id));
      if (row === undefined) return false;
      row.nextDueAt = null;
      return true;
    },
    async delete(companyId, vehicleId, id) {
      const index = serviceRows.findIndex(same(companyId, vehicleId, id));
      if (index === -1) return false;
      serviceRows.splice(index, 1);
      return true;
    },
  };

  const deps = {
    ...world.deps,
    fuel,
    maintenance,
    entitlements: { read: async (companyId: string) => subscription(statuses.get(companyId) ?? "ACTIVE") },
  };

  const a = await world.makeCompany("A", "+998901110001");
  const b = await world.makeCompany("B", "+998902220001");
  const vehicleA = world.addVehicle(a.companyId, world.addKind(a.companyId, "T").id, "01A111AA").id;
  const spareA = world.addVehicle(a.companyId, world.addKind(a.companyId, "S").id, "01A222AA").id;
  const vehicleB = world.addVehicle(b.companyId, world.addKind(b.companyId, "T").id, "01B333BB").id;
  const driver = await world.login(a.companyId, "DRIVER", "+998901110002");
  const profile = world.addDriver(a.companyId, "Haydovchi", "+998901110002", { userId: driver.userId });
  assigned.set(profile.id, vehicleA);
  const staff = await world.login(a.companyId, "STAFF", "+998901110003");

  const get = (cookie: string, path: string) => jsonRequest("GET", path, { cookie });
  const send = (method: string, cookie: string, path: string, body?: unknown) =>
    jsonRequest(method, path, { cookie, body });
  const api = {
    listFuel: (cookie: string, v: string) => handleListFuel(get(cookie, `/api/vehicles/${v}/fuel`), deps, v),
    addFuel: (cookie: string, v: string) =>
      handleCreateFuel(send("POST", cookie, `/api/vehicles/${v}/fuel`, FUEL), deps, v),
    deleteFuel: (cookie: string, v: string, id: string) =>
      handleDeleteFuel(send("DELETE", cookie, `/api/vehicles/${v}/fuel/${id}`), deps, v, id),
    settings: (cookie: string) =>
      handleUpdateFuelSettings(send("PUT", cookie, "/api/fuel/settings", { percent: 50 }), deps),
    listService: (cookie: string, v: string) =>
      handleListMaintenance(get(cookie, `/api/vehicles/${v}/maintenance`), deps, v),
    addService: (cookie: string, v: string) =>
      handleCreateMaintenance(send("POST", cookie, `/api/vehicles/${v}/maintenance`, SERVICE), deps, v),
    clear: (cookie: string, v: string, id: string) =>
      handleClearReminder(
        send("PATCH", cookie, `/api/vehicles/${v}/maintenance/${id}`, { clearNextDue: true }),
        deps,
        v,
        id,
      ),
    deleteService: (cookie: string, v: string, id: string) =>
      handleDeleteMaintenance(send("DELETE", cookie, `/api/vehicles/${v}/maintenance/${id}`), deps, v, id),
  };

  return { a, b, vehicleA, spareA, vehicleB, driver, staff, api, fuelRows, serviceRows, percents, statuses };
}

describe("fuel and maintenance handlers", () => {
  it("keeps company A from reading or writing company B", async () => {
    const t = await setup();
    expect((await t.api.addFuel(t.b.cookie, t.vehicleB)).status).toBe(201);
    expect((await t.api.addService(t.b.cookie, t.vehicleB)).status).toBe(201);
    const responses = [
      await t.api.listFuel(t.a.cookie, t.vehicleB),
      await t.api.addFuel(t.a.cookie, t.vehicleB),
      await t.api.deleteFuel(t.a.cookie, t.vehicleB, "log-1"),
      await t.api.listService(t.a.cookie, t.vehicleB),
      await t.api.addService(t.a.cookie, t.vehicleB),
      await t.api.clear(t.a.cookie, t.vehicleB, "rec-1"),
      await t.api.deleteService(t.a.cookie, t.vehicleB, "rec-1"),
    ];
    expect(responses.map((response) => response.status)).toEqual(responses.map(() => 404));
    expect((await t.api.settings(t.a.cookie)).status).toBe(200);
    expect(t.percents.has(t.b.companyId)).toBe(false);
    expect(t.fuelRows).toHaveLength(1);
    expect(t.serviceRows).toHaveLength(1);
    expect(t.serviceRows[0]?.nextDueAt).not.toBeNull();
  });

  it("lets a driver add fuel only for the assigned vehicle", async () => {
    const t = await setup();
    expect((await t.api.addFuel(t.driver.cookie, t.vehicleA)).status).toBe(201);
    const refused = await t.api.addFuel(t.driver.cookie, t.spareA);
    expect(refused.status).toBe(403);
    expect(await bodyOf(refused)).toMatchObject({ error: { code: "VEHICLE_NOT_ASSIGNED" } });
    expect((await t.api.listFuel(t.driver.cookie, t.vehicleA)).status).toBe(403);
    expect((await t.api.addService(t.driver.cookie, t.vehicleA)).status).toBe(403);
    expect(t.fuelRows).toHaveLength(1);
  });

  it("enforces the permission matrix on writes", async () => {
    const t = await setup();
    expect((await t.api.listFuel(t.staff.cookie, t.vehicleA)).status).toBe(200);
    expect((await t.api.addFuel(t.staff.cookie, t.vehicleA)).status).toBe(403);
    expect((await t.api.addService(t.staff.cookie, t.vehicleA)).status).toBe(403);
    expect((await t.api.settings(t.staff.cookie)).status).toBe(403);
  });

  it("blocks every write of an expired company and keeps reads open", async () => {
    const t = await setup();
    t.statuses.set(t.a.companyId, "EXPIRED");
    const writes = [
      await t.api.addFuel(t.a.cookie, t.vehicleA),
      await t.api.addFuel(t.driver.cookie, t.vehicleA),
      await t.api.deleteFuel(t.a.cookie, t.vehicleA, "log-1"),
      await t.api.settings(t.a.cookie),
      await t.api.addService(t.a.cookie, t.vehicleA),
      await t.api.clear(t.a.cookie, t.vehicleA, "rec-1"),
      await t.api.deleteService(t.a.cookie, t.vehicleA, "rec-1"),
    ];
    expect(writes.map((response) => response.status)).toEqual(writes.map(() => 402));
    expect((await t.api.listFuel(t.a.cookie, t.vehicleA)).status).toBe(200);
    expect((await t.api.listService(t.a.cookie, t.vehicleA)).status).toBe(200);
    expect(t.fuelRows).toHaveLength(0);
    expect(t.serviceRows).toHaveLength(0);
  });
});