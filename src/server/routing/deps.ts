import { getEnv } from "@/lib/env";
import { getDomainDeps } from "@/server/domain/deps";
import { hasFeature } from "@/server/plans/deps";
import type { RoutingHandlerDeps } from "./handlers";
import { createRoutingProvider } from "./provider";

let cached: RoutingHandlerDeps | undefined;

export function getRoutingDeps(): RoutingHandlerDeps {
  if (cached !== undefined) return cached;
  const domain = getDomainDeps();
  cached = {
    sessions: domain.sessions,
    users: domain.users,
    engine: domain.engine,
    appUrl: domain.appUrl,
    provider: createRoutingProvider(getEnv().ROUTING_PROVIDER),
    hasRouting: (companyId) => hasFeature(companyId, "routing"),
  };
  return cached;
}