import { getEnv } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { getDomainDeps } from "@/server/domain/deps";
import { createRoutingProvider } from "@/server/routing/provider";
import { createPrismaCargoCategoryLookup, type CargoCategoryLookup } from "./lookups";
import type { CalculatorDeps } from "./ports";
import { createPrismaRateCardRepo } from "./prisma-repos";

let cached: CalculatorDeps | undefined;
let cachedLookup: CargoCategoryLookup | undefined;

/**
 * Reuses sessions, users, permissions and entitlements of the domain composition root and adds the rate card repo.
 * The routing provider is chosen the same way as in the routing module (ROUTING_PROVIDER), so there is one distance source.
 */
export function getCalculatorDeps(): CalculatorDeps {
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
    entitlements: base.entitlements,
    rateCards: createPrismaRateCardRepo(prisma),
    routing: createRoutingProvider(getEnv().ROUTING_PROVIDER),
  };
  return cached;
}

/** Page-only lookup for the cargo category picker. */
export function getCargoCategoryLookup(): CargoCategoryLookup {
  if (cachedLookup !== undefined) return cachedLookup;
  cachedLookup = createPrismaCargoCategoryLookup(prisma);
  return cachedLookup;
}