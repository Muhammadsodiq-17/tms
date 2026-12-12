import type { Prisma, PrismaClient } from "@prisma/client";
import type { RateCardRecord, RateCardRepo, RateRefName } from "./ports";

const include = { client: { select: { name: true } } } satisfies Prisma.RateCardInclude;

type Row = Prisma.RateCardGetPayload<{ include: typeof include }>;

function toRecord(row: Row): RateCardRecord {
  return {
    id: row.id,
    name: row.name,
    clientId: row.clientId,
    clientName: row.client === null ? null : row.client.name,
    cargoCategoryId: row.cargoCategoryId,
    vehicleKindId: row.vehicleKindId,
    originCountry: row.originCountry,
    originCity: row.originCity,
    destinationCountry: row.destinationCountry,
    destinationCity: row.destinationCity,
    currency: row.currency,
    basePriceMinor: row.basePriceMinor,
    pricePerKmMinor: row.pricePerKmMinor,
    pricePerKgMinor: row.pricePerKgMinor,
    minPriceMinor: row.minPriceMinor,
    validFrom: row.validFrom,
    validTo: row.validTo,
    isActive: row.isActive,
    createdAt: row.createdAt,
  };
}

export function createPrismaRateCardRepo(db: PrismaClient): RateCardRepo {
  return {
    async list(companyId, query) {
      const where: Prisma.RateCardWhereInput = { companyId };
      if (query.status === "active") where.isActive = true;
      if (query.status === "archived") where.isActive = false;
      if (query.q !== null) where.name = { contains: query.q, mode: "insensitive" };
      const [rows, total] = await db.$transaction([
        db.rateCard.findMany({
          where,
          include,
          orderBy: [{ isActive: "desc" }, { name: "asc" }, { id: "asc" }],
          skip: query.offset,
          take: query.limit,
        }),
        db.rateCard.count({ where }),
      ]);
      return { items: rows.map(toRecord), total };
    },

    async find(companyId, id) {
      const row = await db.rateCard.findFirst({ where: { id, companyId }, include });
      return row === null ? null : toRecord(row);
    },

    async listActive(companyId) {
      const rows = await db.rateCard.findMany({ where: { companyId, isActive: true }, include });
      return rows.map(toRecord);
    },

    async missingRefs(companyId, refs) {
      const [client, cargoCategory, vehicleKind] = await Promise.all([
        refs.clientId === null ? 1 : db.client.count({ where: { id: refs.clientId, companyId } }),
        refs.cargoCategoryId === null ? 1 : db.cargoCategory.count({ where: { id: refs.cargoCategoryId, companyId } }),
        refs.vehicleKindId === null ? 1 : db.vehicleKind.count({ where: { id: refs.vehicleKindId, companyId } }),
      ]);
      const missing: RateRefName[] = [];
      if (client === 0) missing.push("client");
      if (cargoCategory === 0) missing.push("cargoCategory");
      if (vehicleKind === 0) missing.push("vehicleKind");
      return missing;
    },

    async create(companyId, input) {
      const row = await db.rateCard.create({ data: { companyId, ...input }, include });
      return toRecord(row);
    },

    async update(companyId, id, patch) {
      const result = await db.rateCard.updateMany({ where: { id, companyId }, data: patch });
      if (result.count === 0) return null;
      const row = await db.rateCard.findFirst({ where: { id, companyId }, include });
      return row === null ? null : toRecord(row);
    },

    async delete(companyId, id) {
      const result = await db.rateCard.deleteMany({ where: { id, companyId } });
      return result.count > 0;
    },
  };
}