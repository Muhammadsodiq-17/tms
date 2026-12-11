import { describe, expect, it } from "vitest";
import { createDomainWorld } from "../../../tests/helpers/domain";
import type { MaintenanceDeps, MaintenanceEntry, MaintenanceRepo, NewMaintenanceEntry } from "./ports";
import { createMaintenanceSchema } from "./schema";
import { addMaintenance, clearReminder, dueReminders, listMaintenance, removeMaintenance } from "./service";

const now = new Date("2026-11-25T12:00:00.000Z");
const day = (value: string): Date => new Date(`${value}T00:00:00.000Z`);

function entry(overrides: Partial<MaintenanceEntry>): MaintenanceEntry {
  return {
    id: "m1",
    vehicleId: "v",
    type: "OIL",
    description: null,
    performedAt: day("2026-10-01"),
    odometerKm: null,
    costMinor: 0n,
    currency: "UZS",
    vendor: null,
    nextDueAt: null,
    nextDueOdometerKm: null,
    createdAt: day("2026-10-01"),
    ...overrides,
  };
}

describe("due reminders", () => {
  it.each([
    ["2026-11-24", "overdue"],
    ["2026-11-25", "soon"],
    ["2026-12-09", "soon"],
    ["2026-12-10", "ok"],
  ])("by date %s is %s", (date, status) => {
    expect(dueReminders([entry({ nextDueAt: day(date) })], 0, now)[0]?.status).toBe(status);
  });

  it.each([
    [10_001, "overdue"],
    [10_000, "soon"],
    [9000, "soon"],
    [8999, "ok"],
  ])("at odometer %i with 10000 km due is %s", (odometer, status) => {
    expect(dueReminders([entry({ nextDueOdometerKm: 10_000 })], odometer, now)[0]?.status).toBe(status);
  });

  it("takes the worse of date and km", () => {
    const reminders = dueReminders([entry({ nextDueAt: day("2027-06-01"), nextDueOdometerKm: 100 })], 200, now);
    expect(reminders[0]).toMatchObject({ status: "overdue", kmLeft: -100 });
  });

  it("lets a newer oil change replace the old reminder but keeps separate repairs", () => {
    const reminders = dueReminders(
      [
        entry({ id: "old-oil", nextDueAt: day("2026-11-01") }),
        entry({ id: "new-oil", performedAt: day("2026-11-10") }),
        entry({ id: "repair-1", type: "REPAIR", nextDueAt: day("2026-11-30") }),
        entry({ id: "repair-2", type: "REPAIR", performedAt: day("2026-11-12") }),
      ],
      0,
      now,
    );
    expect(reminders.map((item) => item.entryId)).toEqual(["repair-1"]);
  });
});

function memoryMaintenance() {
  const rows: Array<MaintenanceEntry & { companyId: string }> = [];
  const created: NewMaintenanceEntry[] = [];
  const find = (companyId: string, vehicleId: string, id: string): number =>
    rows.findIndex((row) => row.companyId === companyId && row.vehicleId === vehicleId && row.id === id);
  const repo: MaintenanceRepo = {
    async listByVehicle(companyId, vehicleId) {
      return rows.filter((row) => row.companyId === companyId && row.vehicleId === vehicleId);
    },
    async create(companyId, input) {
      created.push(input);
      const { expenseCategory: _category, ...fields } = input;
      const row = { ...fields, companyId, id: `m-${rows.length + 1}`, createdAt: now };
      rows.push(row);
      return row;
    },
    async clearNextDue(companyId, vehicleId, id) {
      const row = rows[find(companyId, vehicleId, id)];
      if (row === undefined) return false;
      row.nextDueAt = null;
      row.nextDueOdometerKm = null;
      return true;
    },
    async delete(companyId, vehicleId, id) {
      const index = find(companyId, vehicleId, id);
      if (index === -1) return false;
      rows.splice(index, 1);
      return true;
    },
  };
  return { repo, rows, created };
}

const body = (overrides: Record<string, unknown> = {}) =>
  createMaintenanceSchema.parse({
    type: "OIL",
    performedAt: "2026-11-20",
    currency: "UZS",
    cost: "250 000",
    nextDueAt: "2027-05-20",
    ...overrides,
  });

async function setup() {
  const world = createDomainWorld();
  const store = memoryMaintenance();
  const deps: MaintenanceDeps = { ...world.deps, maintenance: store.repo };
  const a = await world.makeCompany("A", "+998901110001");
  const b = await world.makeCompany("B", "+998902220001");
  const kindB = world.addKind(b.companyId, "TRUCK");
  const foreign = world.addVehicle(b.companyId, kindB.id, "01B333BB");
  return { deps, store, a, b, foreign };
}

describe("maintenance records", () => {
  it("creates an expense category only when there is a cost", async () => {
    const { deps, store, b, foreign } = await setup();
    await addMaintenance(deps, b.companyId, foreign.id, body());
    await addMaintenance(deps, b.companyId, foreign.id, body({ type: "INSPECTION", cost: "" }));
    expect(store.created.map((item) => item.expenseCategory)).toEqual(["REPAIR", null]);
    expect(store.created[0]?.costMinor).toBe(25_000_000n);
  });

  it("clears a reminder without removing the record", async () => {
    const { deps, b, foreign } = await setup();
    const record = await addMaintenance(deps, b.companyId, foreign.id, body());
    await clearReminder(deps, b.companyId, foreign.id, record.id);
    const result = await listMaintenance(deps, b.companyId, foreign.id);
    expect(result.items).toHaveLength(1);
    expect(result.reminders).toEqual([]);
  });

  it("keeps company A away from company B's records", async () => {
    const { deps, store, a, b, foreign } = await setup();
    const record = await addMaintenance(deps, b.companyId, foreign.id, body());
    const missing = { status: 404 };
    await expect(listMaintenance(deps, a.companyId, foreign.id)).rejects.toMatchObject(missing);
    await expect(addMaintenance(deps, a.companyId, foreign.id, body())).rejects.toMatchObject(missing);
    await expect(clearReminder(deps, a.companyId, foreign.id, record.id)).rejects.toMatchObject(missing);
    await expect(removeMaintenance(deps, a.companyId, foreign.id, record.id)).rejects.toMatchObject(missing);
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]?.nextDueAt).not.toBeNull();
  });

  it("rejects future work, a next due that is not later, and companyId in the body", async () => {
    const { deps, b, foreign } = await setup();
    await expect(
      addMaintenance(deps, b.companyId, foreign.id, body({ performedAt: "2027-01-01", nextDueAt: "" })),
    ).rejects.toMatchObject({ code: "FUTURE_DATE" });
    expect(() => body({ nextDueAt: "2026-11-20" })).toThrow();
    expect(() => body({ odometerKm: 500, nextDueOdometerKm: 500 })).toThrow();
    expect(() => body({ companyId: "x" })).toThrow();
  });
});