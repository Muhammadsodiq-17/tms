import { prisma } from "@/lib/prisma";
import { getDomainDeps } from "@/server/domain/deps";
import type { PayrollDeps } from "./ports";
import { createPrismaPayrollRepo } from "./prisma-repos";

let cached: PayrollDeps | undefined;

/** Reuses sessions, users, permissions and entitlements of the domain composition root and adds the payroll repo. */
export function getPayrollDeps(): PayrollDeps {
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
    payroll: createPrismaPayrollRepo(prisma),
  };
  return cached;
}