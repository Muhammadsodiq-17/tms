import { prisma } from "@/lib/prisma";
import { getDomainDeps } from "@/server/domain/deps";
import { createStubRoutingProvider } from "@/server/routing/stub";
import type { CalculatorDeps } from "./ports";
import { createPrismaRateCardRepo } from "./prisma-repos";

let cached: CalculatorDeps | undefined;

/** Reuses sessions, users, permissions and entitlements of the domain composition root and adds the rate card repo and the routing provider. */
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
    routing: createStubRoutingProvider(),
  };
  return cached;
}