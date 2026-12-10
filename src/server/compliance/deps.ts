import { prisma } from "@/lib/prisma";
import { getDomainDeps } from "@/server/domain/deps";
import { getDeps } from "@/server/deps";
import type { ComplianceDeps } from "./ports";
import { createComplianceRepos } from "./prisma-repos";

let cached: ComplianceDeps | undefined;

/** Reuses the sessions, permission engine and directory repositories; adds cargo, document control and audit. */
export function getComplianceDeps(): ComplianceDeps {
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
    clients: base.clients,
    vehicleKinds: base.vehicleKinds,
    vehicles: base.vehicles,
    drivers: base.drivers,
    documents: base.documents,
    plans: base.plans,
    entitlements: base.entitlements,
    audit: getDeps().audit,
    ...createComplianceRepos(prisma),
  };
  return cached;
}
