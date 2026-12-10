import { describe, expect, it } from "vitest";
import { createDomainWorld } from "../../../tests/helpers/domain";
import type { Assignment, FuelDeps, FuelEntry, FuelRepo } from "./ports";
import { createFuelSchema } from "./schema";
import { addFuelLog, computeIntervals, listFuel, removeFuelLog, setAnomalyPercent, type FuelActor } from "./service";

function fill(index: number, odometerKm: number | null, litersCenti: number, fullTank = true): FuelEntry {
  const day = new Date(Date.UTC(2026, 9, index + 1));
  return {
    id: `fill-${index}`,
    vehicleId: "v",
    driverId: null,
    orderId: null,
    litersCenti,
    totalMinor: 100n,
    currency: "UZS",
    odometerKm,
    station: null,
    fullTank,
    filledAt: day,
    createdAt: day,
  };
}

/** Full fills 100 km apart, so each value is also the consumption per 100 km. */
const series = (...values: number[]): FuelEntry[] => [
  fill(0, 1000, 5000),
  ...values.map((value, index) => fill(index + 1, 1000 + (index + 1) * 100, value)),
];

describe("consumption math", () => {
  it("counts partial fills between two full tanks", () => {
    const intervals = computeIntervals([fill(0, 1000, 10_000), fill(1, 1300, 2000, false), fill(2, 1500, 13_000)], 20);
    expect(intervals).toEqual([
      {
        entryId: "fill-2",
        distanceKm: 500,
        litersCenti: 15_000,
        centiPer100Km: 3000,
        usualCentiPer100Km: null,
        anomaly: false,
      },
    ]);
  });

  it("needs two full tanks with readings", () => {
    expect(computeIntervals([fill(0, 1000, 5000)], 20)).toEqual([]);
    expect(computeIntervals([fill(0, 1000, 5000), fill(1, null, 5000)], 20)).toEqual([]);
  });

  it("carries a second fill at the same reading into the next interval", () => {
    const [interval] = computeIntervals([fill(0, 1000, 5000), fill(1, 1000, 1000), fill(2, 1100, 2000)], 20);
    expect(interval?.litersCenti).toBe(3000);
  });
});

describe("anomaly flag", () => {
  const lastFlag = (values: number[], percent: number) => computeIntervals(series(...values), percent).at(-1)?.anomaly;

  it("flags only consumption above the usual by more than the percent", () => {
    expect(lastFlag([3000, 3000, 3000, 3600], 20)).toBe(false);
    expect(lastFlag([3000, 3000, 3000, 3601], 20)).toBe(true);
  });

  it("follows the configured percent", () => {
    expect(lastFlag([3000, 3000, 3000, 3400], 10)).toBe(true);
    expect(lastFlag([3000, 3000, 3000, 3400], 20)).toBe(false);
  });

  it("waits for three earlier intervals", () => {
    expect(lastFlag([3000, 3000, 9000], 20)).toBe(false);
  });

  it("is not distorted by one earlier spike", () => {
    expect(lastFlag([3000, 9000, 3000, 3700], 20)).toBe(true);
  });
});

function memoryFuel() {
  const rows: Array<FuelEntry & { companyId: string }> = [];
  const assignments: Array<Assignment & { companyId: string; driverId: string }> = [];
  const percents = new Map<string, number>();
  const repo: FuelRepo = {
    async listByVehicle(companyId, vehicleId) {
      return rows.filter((row) => row.companyId === companyId && row.vehicleId === vehicleId);
    },
    async create(companyId, input) {
      const row = { ...input, companyId, id: `log-${rows.length + 1}`, createdAt: new Date() };
      rows.push(row);
      return row;
    },
    async delete(companyId, vehicleId, id) {
      const index = rows.findIndex((row) => row.companyId === companyId && row.vehicleId === vehicleId && row.id === id);
      if (index === -1) return false;
      rows.splice(index, 1);
      return true;
    },
    async activeAssignments(companyId, driverId) {
      return assignments
        .filter((item) => item.companyId === companyId && item.driverId === driverId)
        .map(({ vehicleId, orderId }) => ({ vehicleId, orderId }));
    },
    async anomalyPercent(companyId) {
      return percents.get(companyId) ?? 20;
    },
    async setAnomalyPercent(companyId, percent) {
      percents.set(companyId, percent);
    },
  };
  return { repo, rows, assignments, percents };
}

const body = (overrides: Record<string, unknown> = {}) =>
  createFuelSchema.parse({
    liters: "120,5",
    total: "1 500 000",
    currency: "UZS",
    filledAt: "2026-11-20",
    odometerKm: 1000,
    ...overrides,
  });

async function setup() {
  const world = createDomainWorld();
  const fuel = memoryFuel();
  const deps: FuelDeps = { ...world.deps, fuel: fuel.repo };

  const a = await world.makeCompany("A", "+998901110001");
  const b = await world.makeCompany("B", "+998902220001");
  const kindA = world.addKind(a.companyId, "TRUCK");
  const kindB = world.addKind(b.companyId, "TRUCK");
  const mine = world.addVehicle(a.companyId, kindA.id, "01A111AA");
  const other = world.addVehicle(a.companyId, kindA.id, "01A222AA");
  const foreign = world.addVehicle(b.companyId, kindB.id, "01B333BB");

  const login = await world.login(a.companyId, "DRIVER", "+998901110002");
  const driver = world.addDriver(a.companyId, "Haydovchi", "+998901110002", { userId: login.userId });
  fuel.assignments.push({ companyId: a.companyId, driverId: driver.id, vehicleId: mine.id, orderId: "order-1" });

  const ownerA: FuelActor = { companyId: a.companyId, userId: a.ownerId, role: "OWNER" };
  const ownerB: FuelActor = { companyId: b.companyId, userId: b.ownerId, role: "OWNER" };
  const driverActor: FuelActor = { companyId: a.companyId, userId: login.userId, role: "DRIVER" };
  return { world, deps, fuel, a, mine, other, foreign, driver, ownerA, ownerB, driverActor };
}

describe("driver rule", () => {
  it("logs fuel for the assigned vehicle under the driver's own name", async () => {
    const { deps, mine, driver, driverActor } = await setup();
    const entry = await addFuelLog(deps, driverActor, mine.id, body({ driverId: "someone-else" }));
    expect(entry).toMatchObject({
      vehicleId: mine.id,
      driverId: driver.id,
      orderId: "order-1",
      litersCenti: 12_050,
      totalMinor: 150_000_000n,
    });
  });

  it("refuses an unassigned vehicle and another company's vehicle alike", async () => {
    const { deps, fuel, other, foreign, driverActor } = await setup();
    for (const vehicleId of [other.id, foreign.id]) {
      await expect(addFuelLog(deps, driverActor, vehicleId, body())).rejects.toMatchObject({
        status: 403,
        code: "VEHICLE_NOT_ASSIGNED",
      });
    }
    expect(fuel.rows).toHaveLength(0);
  });

  it("obeys the permission matrix", async () => {
    const { world, deps, a, mine, driverActor } = await setup();
    const cell = world.world.permissionCells
      .get(a.companyId)
      ?.find((item) => item.role === "DRIVER" && item.area === "ORDERS" && item.action === "VIEW");
    if (cell === undefined) throw new Error("missing permission cell");
    cell.allowed = false;
    await expect(addFuelLog(deps, driverActor, mine.id, body())).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("does not let a driver read or delete logs", async () => {
    const { deps, mine, driverActor } = await setup();
    await expect(listFuel(deps, driverActor, mine.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(removeFuelLog(deps, driverActor, mine.id, "log-1")).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("tenant isolation and checks", () => {
  it("keeps company A away from company B's vehicle and logs", async () => {
    const { deps, fuel, foreign, ownerA, ownerB } = await setup();
    const entry = await addFuelLog(deps, ownerB, foreign.id, body());
    await expect(listFuel(deps, ownerA, foreign.id)).rejects.toMatchObject({ status: 404 });
    await expect(addFuelLog(deps, ownerA, foreign.id, body())).rejects.toMatchObject({ status: 404 });
    await expect(removeFuelLog(deps, ownerA, foreign.id, entry.id)).rejects.toMatchObject({ status: 404 });
    await setAnomalyPercent(deps, ownerA, 50);
    expect((await listFuel(deps, ownerB, foreign.id)).anomalyPercent).toBe(20);
    expect(fuel.rows).toHaveLength(1);
  });

  it("rejects an odometer reading that runs backwards, and a future date", async () => {
    const { deps, mine, ownerA } = await setup();
    await addFuelLog(deps, ownerA, mine.id, body());
    await expect(
      addFuelLog(deps, ownerA, mine.id, body({ filledAt: "2026-11-21", odometerKm: 900 })),
    ).rejects.toMatchObject({ code: "ODOMETER_CONFLICT" });
    await expect(
      addFuelLog(deps, ownerA, mine.id, body({ filledAt: "2027-01-01", odometerKm: 2000 })),
    ).rejects.toMatchObject({ code: "FUTURE_DATE" });
  });

  it("never accepts companyId or a bad number from the body", () => {
    expect(() => body({ companyId: "x" })).toThrow();
    expect(() => body({ liters: "0" })).toThrow();
    expect(() => body({ liters: "1.234" })).toThrow();
    expect(() => body({ total: "-5" })).toThrow();
  });
});
