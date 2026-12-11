import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPrismaFuelRepo } from "./fuel/prisma-repos";
import { createPrismaInventoryRepo } from "./inventory/prisma-repos";
import { createPrismaMaintenanceRepo } from "./maintenance/prisma-repos";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://e2e:e2e@localhost:5432/yolnoma_e2e";
const db = new PrismaClient({ datasourceUrl: url });
const reachable = await db.$queryRaw`SELECT 1`.then(
  () => true,
  () => false,
);

describe.skipIf(!reachable)("fleet database adapters", () => {
  const fuel = createPrismaFuelRepo(db);
  const maintenance = createPrismaMaintenanceRepo(db);
  const inventory = createPrismaInventoryRepo(db);
  let a = "";
  let b = "";
  let vehicleId = "";
  const at = new Date("2026-11-20T00:00:00.000Z");

  beforeAll(async () => {
    const suffix = randomBytes(4).toString("hex");
    a = (await db.company.create({ data: { name: `Repo A ${suffix}` } })).id;
    b = (await db.company.create({ data: { name: `Repo B ${suffix}` } })).id;
    const kind = await db.vehicleKind.create({ data: { companyId: a, code: "T", name: "T" } });
    const vehicle = await db.vehicle.create({
      data: { companyId: a, kindId: kind.id, plate: `F${suffix}`, capacityKg: 1000 },
    });
    vehicleId = vehicle.id;
  });

  afterAll(async () => {
    const where = { companyId: { in: [a, b] } };
    await db.fuelLog.deleteMany({ where });
    await db.maintenanceRecord.deleteMany({ where });
    await db.stockMovement.deleteMany({ where });
    await db.inventoryItem.deleteMany({ where });
    await db.expense.deleteMany({ where });
    await db.vehicle.deleteMany({ where });
    await db.vehicleKind.deleteMany({ where });
    await db.company.deleteMany({ where: { id: { in: [a, b] } } });
    await db.$disconnect();
  });

  const newItem = (sku: string) => ({
    sku,
    name: sku,
    unit: "pcs",
    minQuantity: 2,
    unitCostMinor: 0n,
    currency: "UZS" as const,
    location: null,
    isActive: true,
  });

  const newMovement = (itemId: string, quantityDelta: number) => ({
    itemId,
    type: quantityDelta > 0 ? ("IN" as const) : ("OUT" as const),
    quantityDelta,
    unitCostMinor: null,
    currency: null,
    vehicleId: null,
    note: null,
    occurredAt: at,
  });

  it("stores litres exactly, links an expense, raises the odometer and stays inside the company", async () => {
    const input = {
      vehicleId,
      driverId: null,
      orderId: null,
      litersCenti: 12_005,
      totalMinor: 5000n,
      currency: "UZS" as const,
      odometerKm: 1500,
      station: null,
      fullTank: true,
      filledAt: at,
    };
    await expect(fuel.create(b, input)).rejects.toMatchObject({ status: 404 });
    const entry = await fuel.create(a, input);
    expect(entry.litersCenti).toBe(12_005);
    expect((await db.vehicle.findUniqueOrThrow({ where: { id: vehicleId } })).odometerKm).toBe(1500);
    expect(await db.expense.count({ where: { companyId: a, category: "FUEL" } })).toBe(1);

    expect(await fuel.listByVehicle(b, vehicleId)).toEqual([]);
    expect(await fuel.delete(b, vehicleId, entry.id)).toBe(false);
    expect(await fuel.delete(a, vehicleId, entry.id)).toBe(true);
    expect(await db.expense.count({ where: { companyId: a, category: "FUEL" } })).toBe(0);

    await fuel.setAnomalyPercent(a, 35);
    expect(await fuel.anomalyPercent(a)).toBe(35);
    expect(await fuel.anomalyPercent(b)).toBe(20);
  });

  it("keeps maintenance records and their expense inside the company", async () => {
    const record = await maintenance.create(a, {
      vehicleId,
      type: "OIL",
      description: null,
      performedAt: at,
      odometerKm: null,
      costMinor: 900n,
      currency: "UZS",
      vendor: "Servis",
      nextDueAt: new Date("2027-05-20T00:00:00.000Z"),
      nextDueOdometerKm: null,
      expenseCategory: "REPAIR",
    });
    expect(await maintenance.clearNextDue(b, vehicleId, record.id)).toBe(false);
    expect(await maintenance.delete(b, vehicleId, record.id)).toBe(false);
    expect(await maintenance.clearNextDue(a, vehicleId, record.id)).toBe(true);
    expect(await maintenance.delete(a, vehicleId, record.id)).toBe(true);
    expect(await db.expense.count({ where: { companyId: a, category: "REPAIR" } })).toBe(0);
  });

  it("never takes stock below zero under parallel withdrawals", async () => {
    const item = await inventory.create(a, newItem("PARALLEL"));
    await inventory.applyMovement(a, newMovement(item.id, 5));
    const results = await Promise.all(
      Array.from({ length: 10 }, () => inventory.applyMovement(a, newMovement(item.id, -1))),
    );
    expect(results.filter((result) => result.status === "ok")).toHaveLength(5);
    expect(results.filter((result) => result.status === "insufficient")).toHaveLength(5);
    expect((await inventory.findById(a, item.id))?.quantityOnHand).toBe(0);
    expect(await inventory.movements(a, item.id, 100)).toHaveLength(6);
  });

  it("isolates items by company and keeps SKUs unique per company", async () => {
    const item = await inventory.create(a, newItem("SAME"));
    await expect(inventory.create(a, newItem("SAME"))).rejects.toMatchObject({ code: "SKU_IN_USE" });
    await expect(inventory.create(b, newItem("SAME"))).resolves.toMatchObject({ sku: "SAME" });
    expect(await inventory.findById(b, item.id)).toBeNull();
    expect(await inventory.update(b, item.id, { name: "X" })).toBeNull();
    expect(await inventory.delete(b, item.id)).toBe("not_found");
    expect(await inventory.applyMovement(b, newMovement(item.id, 1))).toEqual({ status: "not_found" });
  });

  it("filters low stock and refuses to delete an item with history", async () => {
    const low = await inventory.create(a, newItem("LOW"));
    const full = await inventory.create(a, newItem("FULL"));
    await inventory.applyMovement(a, newMovement(full.id, 9));
    const page = await inventory.list(a, { q: null, status: "all", limit: 50, offset: 0, lowOnly: true });
    const skus = page.items.map((item) => item.sku);
    expect(skus).toContain(low.sku);
    expect(skus).not.toContain(full.sku);
    expect(await inventory.delete(a, full.id)).toBe("in_use");
  });
});