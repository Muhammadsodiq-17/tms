import type { PrismaClient } from "@prisma/client";
import type { RemindersRepo } from "./service";

const DEFAULT_WARN_DAYS = 30;
const DEFAULT_TIMEZONE = "Asia/Tashkent";

export function createPrismaRemindersRepo(db: PrismaClient): RemindersRepo {
  return {
    async warnDays(companyId) {
      const policy = await db.documentPolicy.findUnique({
        where: { companyId },
        select: { warnDaysBeforeExpiry: true },
      });
      return policy === null ? DEFAULT_WARN_DAYS : policy.warnDaysBeforeExpiry;
    },
    async timezone(companyId) {
      const company = await db.company.findUnique({ where: { id: companyId }, select: { timezone: true } });
      return company === null ? DEFAULT_TIMEZONE : company.timezone;
    },
    async documents(companyId, from, until) {
      const rows = await db.document.findMany({
        where: { companyId, deletedAt: null, expiresAt: { gte: from, lte: until } },
        orderBy: { expiresAt: "asc" },
        take: 500,
        select: {
          id: true,
          title: true,
          type: true,
          expiresAt: true,
          vehicle: { select: { plate: true } },
          driver: { select: { fullName: true } },
        },
      });
      return rows.flatMap((row) =>
        row.expiresAt === null
          ? []
          : [
              {
                id: row.id,
                title: row.title,
                type: row.type,
                expiresAt: row.expiresAt,
                vehiclePlate: row.vehicle === null ? null : row.vehicle.plate,
                driverName: row.driver === null ? null : row.driver.fullName,
              },
            ],
      );
    },
    async latestMaintenance(companyId) {
      const rows = await db.maintenanceRecord.findMany({
        where: { companyId, vehicle: { isActive: true } },
        orderBy: { performedAt: "desc" },
        distinct: ["vehicleId", "type"],
        take: 2000,
        select: {
          vehicleId: true,
          type: true,
          nextDueAt: true,
          nextDueOdometerKm: true,
          vehicle: { select: { plate: true, odometerKm: true } },
        },
      });
      return rows.map((row) => ({
        vehicleId: row.vehicleId,
        plate: row.vehicle.plate,
        type: row.type,
        nextDueAt: row.nextDueAt,
        nextDueOdometerKm: row.nextDueOdometerKm,
        odometerKm: row.vehicle.odometerKm,
      }));
    },
  };
}