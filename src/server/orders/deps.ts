import { prisma } from "@/lib/prisma";
import { getComplianceDeps } from "@/server/compliance/deps";
import type { OrdersDeps } from "./ports";
import { createOrdersRepos } from "./prisma-repos";

let cached: OrdersDeps | undefined;

/** Reuses everything of the compliance composition root (sessions, permissions, cargo, documents) and adds orders and imports. */
export function getOrdersDeps(): OrdersDeps {
  if (cached !== undefined) return cached;
  const base = getComplianceDeps();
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
    audit: base.audit,
    cargo: base.cargo,
    documentControl: base.documentControl,
    ...createOrdersRepos(prisma),
  };
  return cached;
}
