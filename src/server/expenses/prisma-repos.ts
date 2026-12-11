import { Prisma, type PrismaClient } from "@prisma/client";
import type {
  ExpenseFailure,
  ExpenseFilter,
  ExpenseRecord,
  ExpenseRefName,
  ExpenseRepo,
  ExpenseSource,
} from "./ports";

const include = {
  order: { select: { number: true } },
  vehicle: { select: { plate: true } },
  driver: { select: { fullName: true } },
  fuelLog: { select: { id: true } },
  maintenanceRecord: { select: { id: true } },
} satisfies Prisma.ExpenseInclude;

type Row = Prisma.ExpenseGetPayload<{ include: typeof include }>;

function sourceOf(row: Pick<Row, "fuelLog" | "maintenanceRecord">): ExpenseSource | null {
  if (row.fuelLog !== null) return "FUEL";
  if (row.maintenanceRecord !== null) return "MAINTENANCE";
  return null;
}

function toRecord(row: Row): ExpenseRecord {
  return {
    id: row.id,
    category: row.category,
    amountMinor: row.amountMinor,
    currency: row.currency,
    incurredAt: row.incurredAt,
    description: row.description,
    orderId: row.orderId,
    orderNumber: row.order === null ? null : row.order.number,
    vehicleId: row.vehicleId,
    vehiclePlate: row.vehicle === null ? null : row.vehicle.plate,
    driverId: row.driverId,
    driverName: row.driver === null ? null : row.driver.fullName,
    source: sourceOf(row),
    createdAt: row.createdAt,
  };
}

function whereOf(companyId: string, filter: ExpenseFilter): Prisma.ExpenseWhereInput {
  const where: Prisma.ExpenseWhereInput = { companyId };
  if (filter.category !== null) where.category = filter.category;
  if (filter.currency !== null) where.currency = filter.currency;
  if (filter.orderId !== null) where.orderId = filter.orderId;
  if (filter.vehicleId !== null) where.vehicleId = filter.vehicleId;
  if (filter.driverId !== null) where.driverId = filter.driverId;
  if (filter.from !== null || filter.to !== null) {
    where.incurredAt = {
      ...(filter.from === null ? {} : { gte: filter.from }),
      ...(filter.to === null ? {} : { lte: filter.to }),
    };
  }
  if (filter.q !== null) where.description = { contains: filter.q, mode: "insensitive" };
  if (filter.source === "manual") {
    where.AND = [{ fuelLog: { is: null } }, { maintenanceRecord: { is: null } }];
  } else if (filter.source === "linked") {
    where.OR = [{ fuelLog: { isNot: null } }, { maintenanceRecord: { isNot: null } }];
  }
  return where;
}

/** Only rows that no fuel entry or maintenance record owns may be changed here. */
const manualOnly = { fuelLog: { is: null }, maintenanceRecord: { is: null } } satisfies Prisma.ExpenseWhereInput;

export function createPrismaExpenseRepo(db: PrismaClient): ExpenseRepo {
  async function whyRefused(companyId: string, id: string): Promise<ExpenseFailure> {
    const row = await db.expense.findFirst({ where: { id, companyId }, include });
    if (row === null) return { ok: false, reason: "NOT_FOUND" };
    const source = sourceOf(row);
    return source === null ? { ok: false, reason: "NOT_FOUND" } : { ok: false, reason: "LINKED", source };
  }

  return {
    async list(companyId, query) {
      const where = whereOf(companyId, query);
      const [rows, total] = await db.$transaction([
        db.expense.findMany({
          where,
          include,
          orderBy: [{ incurredAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
          skip: query.offset,
          take: query.limit,
        }),
        db.expense.count({ where }),
      ]);
      return { items: rows.map(toRecord), total };
    },

    async totals(companyId, filter) {
      const groups = await db.expense.groupBy({
        by: ["currency", "category"],
        where: whereOf(companyId, filter),
        _sum: { amountMinor: true },
        _count: { _all: true },
      });
      return groups.map((group) => ({
        currency: group.currency,
        category: group.category,
        totalMinor: group._sum.amountMinor ?? 0n,
        count: group._count._all,
      }));
    },

    async find(companyId, id) {
      const row = await db.expense.findFirst({ where: { id, companyId }, include });
      return row === null ? null : toRecord(row);
    },

    async missingRefs(companyId, refs) {
      const [order, vehicle, driver] = await Promise.all([
        refs.orderId === null ? 1 : db.order.count({ where: { id: refs.orderId, companyId } }),
        refs.vehicleId === null ? 1 : db.vehicle.count({ where: { id: refs.vehicleId, companyId } }),
        refs.driverId === null ? 1 : db.driver.count({ where: { id: refs.driverId, companyId } }),
      ]);
      const missing: ExpenseRefName[] = [];
      if (order === 0) missing.push("order");
      if (vehicle === 0) missing.push("vehicle");
      if (driver === 0) missing.push("driver");
      return missing;
    },

    async create(companyId, input) {
      const row = await db.expense.create({ data: { companyId, ...input }, include });
      return toRecord(row);
    },

    async update(companyId, id, patch) {
      const result = await db.expense.updateMany({ where: { id, companyId, ...manualOnly }, data: patch });
      if (result.count === 0) return whyRefused(companyId, id);
      const row = await db.expense.findFirst({ where: { id, companyId }, include });
      return row === null ? { ok: false, reason: "NOT_FOUND" } : { ok: true, expense: toRecord(row) };
    },

    async delete(companyId, id) {
      const result = await db.expense.deleteMany({ where: { id, companyId, ...manualOnly } });
      if (result.count === 0) return whyRefused(companyId, id);
      return { ok: true };
    },
  };
}