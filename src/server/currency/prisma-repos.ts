import { Prisma, type PrismaClient } from "@prisma/client";
import type { CurrencyCode } from "@/lib/money";
import { ApiError } from "@/server/http";
import type { CurrencyRepo, RateRecord } from "./ports";

const rateSelect = {
  currency: true,
  rateScaled: true,
  updatedAt: true,
  updatedBy: { select: { fullName: true } },
} as const;

function toRate(row: {
  currency: CurrencyCode;
  rateScaled: bigint;
  updatedAt: Date;
  updatedBy: { fullName: string } | null;
}): RateRecord {
  return {
    currency: row.currency,
    rateScaled: row.rateScaled,
    updatedAt: row.updatedAt,
    updatedByName: row.updatedBy === null ? null : row.updatedBy.fullName,
  };
}

export function createPrismaCurrencyRepo(db: PrismaClient): CurrencyRepo {
  return {
    async baseCurrency(companyId) {
      const company = await db.company.findFirst({
        where: { id: companyId, deletedAt: null },
        select: { baseCurrency: true },
      });
      return company === null ? null : company.baseCurrency;
    },
    async listRates(companyId) {
      const rows = await db.exchangeRate.findMany({ where: { companyId }, select: rateSelect });
      return rows.map(toRate);
    },
    async setRate(companyId, input) {
      try {
        return await db.$transaction(
          async (tx) => {
            const key = { companyId_currency: { companyId, currency: input.currency } };
            const existing = await tx.exchangeRate.findUnique({ where: key, select: rateSelect });
            if (existing !== null && existing.rateScaled === input.rateScaled) {
              return { changed: false, rate: toRate(existing) };
            }
            const saved = await tx.exchangeRate.upsert({
              where: key,
              create: { companyId, currency: input.currency, rateScaled: input.rateScaled, updatedById: input.userId },
              update: { rateScaled: input.rateScaled, updatedById: input.userId },
              select: rateSelect,
            });
            await tx.exchangeRateHistory.create({
              data: {
                companyId,
                currency: input.currency,
                oldRateScaled: existing === null ? null : existing.rateScaled,
                newRateScaled: input.rateScaled,
                reason: input.reason,
                changedById: input.userId,
                changedAt: input.now,
              },
            });
            return { changed: true, rate: toRate(saved) };
          },
          { isolationLevel: "Serializable" },
        );
      } catch (error) {
        // A parallel change to the same rate: serialization failure or unique violation.
        if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2034" || error.code === "P2002")) {
          throw new ApiError(409, "RATE_CONFLICT");
        }
        throw error;
      }
    },
    async history(companyId, query) {
      const rows = await db.exchangeRateHistory.findMany({
        where: {
          companyId,
          ...(query.currency === null ? {} : { currency: query.currency }),
          ...(query.before === null ? {} : { changedAt: { lt: query.before } }),
        },
        orderBy: [{ changedAt: "desc" }, { id: "desc" }],
        take: query.limit,
        select: {
          id: true,
          currency: true,
          oldRateScaled: true,
          newRateScaled: true,
          reason: true,
          changedById: true,
          changedAt: true,
          changedBy: { select: { fullName: true } },
        },
      });
      return rows.map((row) => ({
        id: row.id,
        currency: row.currency,
        oldRateScaled: row.oldRateScaled,
        newRateScaled: row.newRateScaled,
        reason: row.reason,
        changedById: row.changedById,
        changedByName: row.changedBy === null ? null : row.changedBy.fullName,
        changedAt: row.changedAt,
      }));
    },
  };
}