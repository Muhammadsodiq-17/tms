import { prisma } from "@/lib/prisma";
import { createCardProvider, parsePaymentProviderKind } from "@/server/billing/providers";
import { getDomainDeps } from "@/server/domain/deps";
import type { BillingDeps } from "./billing-ports";
import { createPrismaAddOnRepo } from "./prisma-addon-repo";
import { createPrismaBillingRepo } from "./prisma-billing-repo";
import { createPrismaEntitlementRepo } from "./prisma-repos";

let cached: BillingDeps | undefined;

/**
 * Composition root of the billing routes. Reuses the sessions, users, permission engine and plan repo
 * of the domain deps. The stub activation switch is true only when NODE_ENV is "development".
 * PAYMENT_PROVIDER is "stub" (default) or "live"; any other value is a configuration error.
 */
export function getBillingDeps(): BillingDeps {
  if (cached !== undefined) return cached;
  const base = getDomainDeps();
  cached = {
    sessions: base.sessions,
    users: base.users,
    engine: base.engine,
    now: base.now,
    get appUrl() {
      return base.appUrl;
    },
    plans: base.plans,
    entitlements: createPrismaEntitlementRepo(prisma),
    addOns: createPrismaAddOnRepo(prisma),
    billing: createPrismaBillingRepo(prisma),
    payments: createCardProvider(parsePaymentProviderKind(process.env.PAYMENT_PROVIDER)),
    allowStubActivation: process.env.NODE_ENV === "development",
  };
  return cached;
}