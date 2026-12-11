import { Prisma, type FuelLog, type PrismaClient } from "@prisma/client";
import { notFound } from "@/server/domain/http";
import { ACTIVE_ASSIGNMENT_STATUSES, type FuelEntry, type FuelRepo } from "./ports";

const DEFAULT_ANOMALY_PERCENT = 20;
const LIST_LIMIT = 500;

function toEntry(row: FuelLog): FuelEntry {
  return {
    id: row.id,
    vehicleId: row.vehicleId,
    driverId: row.driverId,
    orderId: row.orderId,
    litersCenti: row.liters.mul(100).toNumber(),
    totalMinor: row.totalMinor,
    currency: row.currency,
    odometerKm: row.odometerKm,
    station: row.station,
    fullTank: row.fullTank,
    filledAt: row.filledAt,
    createdAt: row.createdAt,
  };
}

export function createPrismaFuelRepo(db: PrismaClient): FuelRepo {
  return {
    async listByVehicle(companyId, vehicleId) {
      const rows = await db.fuelLog.findMany({
        where: { companyId, vehicleId },
        orderBy: [{ filledAt: "desc" }, { createdAt: "desc" }],
        take: LIST_LIMIT,
      });
      return rows.map(toEntry);
    },

    async create(companyId, input) {
      return db.$transaction(async (tx) => {
        const vehicle = await tx.vehicle.findFirst({
          where: { id: input.vehicleId, companyId },
          select: { id: true },
        });
        if (vehicle === null) throw notFound();

        const expense = await tx.expense.create({
          data: {
            companyId,
            category: "FUEL",
            amountMinor: input.totalMinor,
            currency: input.currency,
            incurredAt: input.filledAt,
            description: input.station,
            vehicleId: input.vehicleId,
            driverId: input.driverId,
            orderId: input.orderId,
          },
        });
        const { litersCenti, ...fields } = input;
        const row = await tx.fuelLog.create({
          data: {
            ...fields,
            companyId,
            liters: new Prisma.Decimal(litersCenti).div(100),
            expenseId: expense.id,
          },
        });
        if (input.odometerKm !== null) {
          await tx.vehicle.updateMany({
            where: { id: input.vehicleId, companyId, odometerKm: { lt: input.odometerKm } },
            data: { odometerKm: input.odometerKm },
          });
        }
        return toEntry(row);
      });
    },

    async delete(companyId, vehicleId, id) {
      return db.$transaction(async (tx) => {
        const row = await tx.fuelLog.findFirst({
          where: { id, companyId, vehicleId },
          select: { expenseId: true },
        });
        if (row === null) return false;
        const { count } = await tx.fuelLog.deleteMany({ where: { id, companyId } });
        if (count === 0) return false;
        if (row.expenseId !== null) {
          await tx.expense.deleteMany({ where: { id: row.expenseId, companyId } });
        }
        return true;
      });
    },

    async activeAssignments(companyId, driverId) {
      const orders = await db.order.findMany({
        where: {
          companyId,
          driverId,
          vehicleId: { not: null },
          status: { in: [...ACTIVE_ASSIGNMENT_STATUSES] },
        },
        select: { id: true, vehicleId: true },
        orderBy: { plannedPickupAt: "asc" },
      });
      return orders.flatMap((order) =>
        order.vehicleId === null ? [] : [{ vehicleId: order.vehicleId, orderId: order.id }],
      );
    },

    async anomalyPercent(companyId) {
      const company = await db.company.findUnique({
        where: { id: companyId },
        select: { fuelAnomalyPercent: true },
      });
      return company?.fuelAnomalyPercent ?? DEFAULT_ANOMALY_PERCENT;
    },

    async setAnomalyPercent(companyId, percent) {
      await db.company.update({ where: { id: companyId }, data: { fuelAnomalyPercent: percent } });
    },
  };
}