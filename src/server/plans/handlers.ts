import { requirePermission } from "@/server/auth/guards";
import type { DomainDeps } from "@/server/domain/ports";
import { handle, jsonResponse } from "@/server/http";
import { getPlanUsage } from "./limits";

export function handlePlanUsage(request: Request, deps: DomainDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("VEHICLES", "VIEW")(request, deps);
    const usage = await getPlanUsage(deps.plans, ctx.companyId, deps.now());
    const open = usage.status !== "EXPIRED";
    return jsonResponse({
      plan: usage.plan,
      status: usage.status,
      trialEndsAt: usage.trialEndsAt === null ? null : usage.trialEndsAt.toISOString(),
      vehicles: usage.vehicles,
      users: usage.users,
      canAddVehicle: open && usage.vehicles.used < usage.vehicles.max,
      canAddUser: open && (usage.users.max === null || usage.users.used < usage.users.max),
    });
  });
}