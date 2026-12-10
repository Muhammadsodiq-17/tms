import type { PrismaClient } from "@prisma/client";
import type { EntitlementRepo } from "./ports";

export type EntitlementDb = Pick<PrismaClient, "subscription">;

export function createPrismaEntitlementRepo(db: EntitlementDb): EntitlementRepo {
  return {
    async read(companyId) {
      const row = await db.subscription.findUnique({
        where: { companyId },
        select: {
          status: true,
          trialEndsAt: true,
          currentPeriodEnd: true,
          expiredAt: true,
          plan: {
            select: {
              code: true,
              name: true,
              includesGps: true,
              includesRouting: true,
              includesAnalytics: true,
              includesInventory: true,
              includesApiAccess: true,
              includesTelegram: true,
              includesSms: true,
            },
          },
          addOns: {
            where: { companyId },
            select: { activatedAt: true, expiresAt: true, addOn: { select: { code: true } } },
          },
        },
      });
      if (row === null) return null;
      return {
        status: row.status,
        trialEndsAt: row.trialEndsAt,
        currentPeriodEnd: row.currentPeriodEnd,
        expiredAt: row.expiredAt,
        plan: row.plan,
        addOns: row.addOns.map((addOn) => ({
          code: addOn.addOn.code,
          activatedAt: addOn.activatedAt,
          expiresAt: addOn.expiresAt,
        })),
      };
    },
  };
}
