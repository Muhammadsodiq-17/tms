import { prisma } from "@/lib/prisma";
import { getDomainDeps } from "@/server/domain/deps";
import type { ExpensesDeps } from "./ports";
import { createPrismaExpenseRepo } from "./prisma-repos";

let cached: ExpensesDeps | undefined;

/** Reuses sessions, users, permissions and entitlements of the domain composition root and adds the expense repo. */
export function getExpensesDeps(): ExpensesDeps {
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
    expenses: createPrismaExpenseRepo(prisma),
  };
  return cached;
}