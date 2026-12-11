import type { PrismaClient } from "@prisma/client";
import type { BillingRepo } from "./billing-ports";

export type BillingDb = Pick<PrismaClient, "plan" | "subscription">;

const DAY_MS = 86_400_000;

export function createPrismaBillingRepo(db: BillingDb): BillingRepo {
  return {
    async listPlans() {
      return db.plan.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: "asc" },
        select: {
          code: true,
          name: true,
          maxVehicles: true,
          maxUsers: true,
          monthlyPriceMinor: true,
          currency: true,
          includesGps: true,
          includesRouting: true,
          includesAnalytics: true,
          includesInventory: true,
          includesApiAccess: true,
          includesTelegram: true,
          includesSms: true,
        },
      });
    },

    async activatePlan(companyId, planCode, now, periodDays) {
      const plan = await db.plan.findFirst({ where: { code: planCode, isActive: true }, select: { id: true } });
      if (plan === null) return "plan_not_found";

      const current = await db.subscription.findUnique({
        where: { companyId },
        select: { status: true, currentPeriodEnd: true },
      });
      if (current === null) return "no_subscription";

      // Paying early extends a running paid period instead of cutting it short.
      const base =
        current.status === "ACTIVE" && current.currentPeriodEnd.getTime() > now.getTime()
          ? current.currentPeriodEnd
          : now;

      await db.subscription.update({
        where: { companyId },
        data: {
          planId: plan.id,
          status: "ACTIVE",
          currentPeriodStart: now,
          currentPeriodEnd: new Date(base.getTime() + periodDays * DAY_MS),
          trialEndsAt: null,
          expiredAt: null,
        },
      });
      return "activated";
    },
  };
}