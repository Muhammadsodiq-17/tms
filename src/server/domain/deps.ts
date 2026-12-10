import { prisma } from "@/lib/prisma";
import { getDeps } from "@/server/deps";
import type { DomainDeps } from "./ports";
import { createDomainRepos } from "./prisma-repos";
import { createPrismaEntitlementRepo } from "@/server/plans/prisma-repos";

let cached: DomainDeps | undefined;

/** Reuses the sessions, users and permission engine of the auth composition root. */
export function getDomainDeps(): DomainDeps {
  if (cached !== undefined) return cached;
  const auth = getDeps();
  cached = {
    sessions: auth.sessions,
    users: auth.users,
    engine: auth.engine,
    now: auth.now,
    get appUrl() {
      return auth.appUrl;
    },
    entitlements: createPrismaEntitlementRepo(prisma),
    ...createDomainRepos(prisma),
  };
  return cached;
}
