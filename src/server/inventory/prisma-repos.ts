import { Prisma, type InventoryItem, type PrismaClient, type StockMovement } from "@prisma/client";
import { ApiError } from "@/server/http";
import { MAX_QUANTITY, type InventoryRepo, type ItemRecord, type MovementRecord } from "./ports";

function toItem(row: InventoryItem): ItemRecord {
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    unit: row.unit,
    quantityOnHand: row.quantityOnHand,
    minQuantity: row.minQuantity,
    unitCostMinor: row.unitCostMinor,
    currency: row.currency,
    location: row.location,
    isActive: row.isActive,
  };
}

function toMovement(row: StockMovement): MovementRecord {
  return {
    id: row.id,
    itemId: row.itemId,
    type: row.type,
    quantityDelta: row.quantityDelta,
    unitCostMinor: row.unitCostMinor,
    currency: row.currency,
    vehicleId: row.vehicleId,
    note: row.note,
    occurredAt: row.occurredAt,
  };
}

const hasCode = (error: unknown, code: string): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;

const skuError = (error: unknown): unknown => (hasCode(error, "P2002") ? new ApiError(409, "SKU_IN_USE") : error);

export function createPrismaInventoryRepo(db: PrismaClient): InventoryRepo {
  const findById: InventoryRepo["findById"] = async (companyId, id) => {
    const row = await db.inventoryItem.findFirst({ where: { id, companyId } });
    return row === null ? null : toItem(row);
  };

  return {
    findById,

    async list(companyId, query) {
      const where: Prisma.InventoryItemWhereInput = { companyId };
      if (query.status !== "all") where.isActive = query.status === "active";
      if (query.q !== null) {
        const contains = { contains: query.q, mode: "insensitive" as const };
        where.OR = [{ sku: contains }, { name: contains }, { location: contains }];
      }
      if (query.lowOnly) {
        where.minQuantity = { gt: 0 };
        where.quantityOnHand = { lte: db.inventoryItem.fields.minQuantity };
      }
      const [rows, total] = await Promise.all([
        db.inventoryItem.findMany({ where, orderBy: { name: "asc" }, take: query.limit, skip: query.offset }),
        db.inventoryItem.count({ where }),
      ]);
      return { items: rows.map(toItem), total };
    },

    async create(companyId, input) {
      try {
        return toItem(await db.inventoryItem.create({ data: { ...input, companyId } }));
      } catch (error) {
        throw skuError(error);
      }
    },

    async update(companyId, id, patch) {
      try {
        const { count } = await db.inventoryItem.updateMany({ where: { id, companyId }, data: patch });
        return count === 0 ? null : findById(companyId, id);
      } catch (error) {
        throw skuError(error);
      }
    },

    async delete(companyId, id) {
      if ((await findById(companyId, id)) === null) return "not_found";
      try {
        const { count } = await db.inventoryItem.deleteMany({ where: { id, companyId } });
        return count === 0 ? "not_found" : "deleted";
      } catch (error) {
        // The movement foreign key is "Restrict".
        if (hasCode(error, "P2003")) return "in_use";
        throw error;
      }
    },

    async movements(companyId, itemId, limit) {
      const rows = await db.stockMovement.findMany({
        where: { companyId, itemId },
        orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
        take: limit,
      });
      return rows.map(toMovement);
    },

    async applyMovement(companyId, movement) {
      const delta = movement.quantityDelta;
      return db.$transaction(async (tx) => {
        const key = { id: movement.itemId, companyId };
        // Check and change in one statement: Postgres rechecks the condition after waiting for the row lock.
        const { count } = await tx.inventoryItem.updateMany({
          where: { ...key, quantityOnHand: delta < 0 ? { gte: -delta } : { lte: MAX_QUANTITY - delta } },
          data: { quantityOnHand: { increment: delta } },
        });
        const item = await tx.inventoryItem.findFirst({ where: key });
        if (item === null) return { status: "not_found" as const };
        if (count === 0) {
          const status = delta < 0 ? ("insufficient" as const) : ("too_large" as const);
          return { status, onHand: item.quantityOnHand };
        }
        const row = await tx.stockMovement.create({ data: { ...movement, companyId } });
        return { status: "ok" as const, item: toItem(item), movement: toMovement(row) };
      }, { maxWait: 15000, timeout: 15000 });
    },
  };
}
