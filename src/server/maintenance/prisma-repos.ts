import type { MaintenanceRecord, PrismaClient } from "@prisma/client";
import { notFound } from "@/server/domain/http";
import type { MaintenanceEntry, MaintenanceRepo } from "./ports";

function toEntry(row: MaintenanceRecord): MaintenanceEntry {
  return {
    id: row.id,
    vehicleId: row.vehicleId,
    type: row.type,
    description: row.description,
    performedAt: row.performedAt,
    odometerKm: row.odometerKm,
    costMinor: row.costMinor,
    currency: row.currency,
    vendor: row.vendor,
    nextDueAt: row.nextDueAt,
    nextDueOdometerKm: row.nextDueOdometerKm,
    createdAt: row.createdAt,
  };
}

export function createPrismaMaintenanceRepo(db: PrismaClient): MaintenanceRepo {
  return {
    async listByVehicle(companyId, vehicleId) {
      const rows = await db.maintenanceRecord.findMany({
        where: { companyId, vehicleId },
        orderBy: [{ performedAt: "desc" }, { createdAt: "desc" }],
      });
      return rows.map(toEntry);
    },

    async create(companyId, input) {
      const { expenseCategory, ...fields } = input;
      return db.$transaction(async (tx) => {
        const vehicle = await tx.vehicle.findFirst({
          where: { id: input.vehicleId, companyId },
          select: { id: true },
        });
        if (vehicle === null) throw notFound();

        let expenseId: string | null = null;
        if (expenseCategory !== null) {
          const expense = await tx.expense.create({
            data: {
              companyId,
              category: expenseCategory,
              amountMinor: input.costMinor,
              currency: input.currency,
              incurredAt: input.performedAt,
              description: input.description ?? input.vendor,
              vehicleId: input.vehicleId,
            },
          });
          expenseId = expense.id;
        }
        const row = await tx.maintenanceRecord.create({ data: { ...fields, companyId, expenseId } });
        if (input.odometerKm !== null) {
          await tx.vehicle.updateMany({
            where: { id: input.vehicleId, companyId, odometerKm: { lt: input.odometerKm } },
            data: { odometerKm: input.odometerKm },
          });
        }
        return toEntry(row);
      });
    },

    async clearNextDue(companyId, vehicleId, id) {
      const { count } = await db.maintenanceRecord.updateMany({
        where: { id, companyId, vehicleId },
        data: { nextDueAt: null, nextDueOdometerKm: null },
      });
      return count > 0;
    },

    async delete(companyId, vehicleId, id) {
      return db.$transaction(async (tx) => {
        const row = await tx.maintenanceRecord.findFirst({
          where: { id, companyId, vehicleId },
          select: { expenseId: true },
        });
        if (row === null) return false;
        const { count } = await tx.maintenanceRecord.deleteMany({ where: { id, companyId } });
        if (count === 0) return false;
        if (row.expenseId !== null) {
          await tx.expense.deleteMany({ where: { id: row.expenseId, companyId } });
        }
        return true;
      });
    },
  };
}