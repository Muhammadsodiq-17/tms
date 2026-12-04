import type { AddOnCode, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export type SubscriptionReader = Pick<PrismaClient, "subscription">;

/** Temporary gate until Part 12. Reads only the subscription and its add-ons. */
export async function hasAddOn(
  companyId: string,
  code: AddOnCode,
  db: SubscriptionReader = prisma,
  now: Date = new Date(),
): Promise<boolean> {
  const subscription = await db.subscription.findUnique({
    where: { companyId },
    select: {
      status: true,
      trialEndsAt: true,
      addOns: {
        where: { companyId, addOn: { code }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        select: { id: true },
        take: 1,
      },
    },
  });
  if (subscription === null || subscription.status === "EXPIRED") return false;
  if (subscription.status === "TRIAL" && subscription.trialEndsAt !== null && subscription.trialEndsAt <= now) {
    return false;
  }
  return subscription.addOns.length > 0;
}