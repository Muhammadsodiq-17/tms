import { Prisma, type PrismaClient } from "@prisma/client";
import { COUNTED_STATUSES, type PayrollDriver, type PayrollFailure, type PayrollRecord, type PayrollRepo } from "./ports";

const include = { driver: { select: { fullName: true } } } satisfies Prisma.PayrollEntryInclude;
type Row = Prisma.PayrollEntryGetPayload<{ include: typeof include }>;

const driverSelect = {
  id: true,
  fullName: true,
  payCurrency: true,
  defaultBasePayMinor: true,
  defaultPerTripPayMinor: true,
} satisfies Prisma.DriverSelect;
type DriverRow = Prisma.DriverGetPayload<{ select: typeof driverSelect }>;

function toDriver(row: DriverRow): PayrollDriver {
  return {
    id: row.id,
    fullName: row.fullName,
    payCurrency: row.payCurrency ?? "UZS",
    defaultBasePayMinor: row.defaultBasePayMinor ?? BigInt(0),
    defaultPerTripPayMinor: row.defaultPerTripPayMinor ?? BigInt(0),
  };
}

function toRecord(row: Row): PayrollRecord {
  const { driver, companyId: _companyId, ...rest } = row;
  return { ...rest, driverName: driver.fullName };
}

export function tripWhere(companyId: string, driverId: string, from: Date, to: Date): Prisma.OrderWhereInput {
  const range = { gte: from, lte: to };
  return {
    companyId,
    driverId,
    status: { in: [...COUNTED_STATUSES] },
    OR: [{ actualDeliveryAt: range }, { actualDeliveryAt: null, plannedDeliveryAt: range }],
  };
}

function overlapWhere(companyId: string, driverId: string, from: Date, to: Date): Prisma.PayrollEntryWhereInput {
  return { companyId, driverId, periodStart: { lte: to }, periodEnd: { gte: from } };
}

export function createPrismaPayrollRepo(db: PrismaClient): PayrollRepo {
  async function findRecord(companyId: string, id: string): Promise<PayrollRecord | null> {
    const row = await db.payrollEntry.findFirst({ where: { id, companyId }, include });
    return row === null ? null : toRecord(row);
  }

  async function refused(companyId: string, id: string): Promise<PayrollFailure> {
    const row = await findRecord(companyId, id);
    if (row === null) return { ok: false, reason: "NOT_FOUND" };
    return { ok: false, reason: row.paidAt === null ? "CONFLICT" : "PAID" };
  }

  async function written(companyId: string, id: string) {
    const entry = await findRecord(companyId, id);
    return entry === null ? ({ ok: false, reason: "NOT_FOUND" } as const) : ({ ok: true, entry } as const);
  }

  return {
    async listDrivers(companyId) {
      const rows = await db.driver.findMany({ where: { companyId }, select: driverSelect, orderBy: { fullName: "asc" } });
      return rows.map(toDriver);
    },

    async findDriver(companyId, driverId) {
      const row = await db.driver.findFirst({ where: { id: driverId, companyId }, select: driverSelect });
      return row === null ? null : toDriver(row);
    },

    async updateDriverPay(companyId, driverId, pay) {
      // companyId is part of the condition, so a driver of another company is never touched.
      const result = await db.driver.updateMany({
        where: { id: driverId, companyId },
        data: {
          payCurrency: pay.payCurrency,
          defaultBasePayMinor: pay.defaultBasePayMinor,
          defaultPerTripPayMinor: pay.defaultPerTripPayMinor,
        },
      });
      if (result.count === 0) return null;
      const row = await db.driver.findFirst({ where: { id: driverId, companyId }, select: driverSelect });
      return row === null ? null : toDriver(row);
    },

    countTrips(companyId, driverId, from, to) {
      return db.order.count({ where: tripWhere(companyId, driverId, from, to) });
    },

    async overlaps(companyId, driverId, from, to) {
      return (await db.payrollEntry.count({ where: overlapWhere(companyId, driverId, from, to) })) > 0;
    },

    async list(companyId, query) {
      const where: Prisma.PayrollEntryWhereInput = { companyId };
      if (query.driverId !== null) where.driverId = query.driverId;
      if (query.status === "paid") where.paidAt = { not: null };
      if (query.status === "unpaid") where.paidAt = null;
      const [rows, total] = await db.$transaction([
        db.payrollEntry.findMany({
          where,
          include,
          orderBy: [{ periodStart: "desc" }, { createdAt: "desc" }, { id: "desc" }],
          skip: query.offset,
          take: query.limit,
        }),
        db.payrollEntry.count({ where }),
      ]);
      return { items: rows.map(toRecord), total };
    },

    find: findRecord,

    async create(companyId, input) {
      try {
        return await db.$transaction(
          async (tx) => {
            const clash = await tx.payrollEntry.count({
              where: overlapWhere(companyId, input.driverId, input.periodStart, input.periodEnd),
            });
            if (clash > 0) return { ok: false, reason: "OVERLAP" } as const;
            const row = await tx.payrollEntry.create({ data: { companyId, ...input }, include });
            return { ok: true, entry: toRecord(row) } as const;
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError) {
          if (error.code === "P2002") return { ok: false, reason: "OVERLAP" };
          if (error.code === "P2034") return { ok: false, reason: "CONFLICT" };
        }
        throw error;
      }
    },

    async update(companyId, id, expectedUpdatedAt, patch) {
      const result = await db.payrollEntry.updateMany({
        where: { id, companyId, paidAt: null, updatedAt: expectedUpdatedAt },
        data: patch,
      });
      return result.count === 0 ? refused(companyId, id) : written(companyId, id);
    },

    async markPaid(companyId, id, paidAt) {
      const result = await db.payrollEntry.updateMany({ where: { id, companyId, paidAt: null }, data: { paidAt } });
      return result.count === 0 ? refused(companyId, id) : written(companyId, id);
    },

    async delete(companyId, id) {
      const result = await db.payrollEntry.deleteMany({ where: { id, companyId, paidAt: null } });
      return result.count === 0 ? refused(companyId, id) : { ok: true };
    },
  };
}