import { prisma } from "@/lib/prisma";
import { createPrismaCurrencyRepo } from "@/server/currency/prisma-repos";
import { getDeps } from "@/server/deps";
import { hasFeature } from "@/server/plans/deps";
import type { ReportsDeps } from "./ports";
import { createPrismaReportsRepo } from "./prisma-repos";

let cached: ReportsDeps | undefined;

/** Built from the app-level deps because the view currency preference needs their key-value store. */
export function getReportsDeps(): ReportsDeps {
  if (cached !== undefined) return cached;
  const base = getDeps();
  cached = {
    sessions: base.sessions,
    users: base.users,
    engine: base.engine,
    now: base.now,
    kv: base.kv,
    repo: createPrismaReportsRepo(prisma),
    rates: createPrismaCurrencyRepo(prisma),
    hasAnalytics: (companyId) => hasFeature(companyId, "analytics"),
  };
  return cached;
}