import type { PermissionAction } from "@prisma/client";
import { requirePermission, type GuardDeps } from "@/server/auth/guards";
import { ApiError, getRequestMeta } from "@/server/http";
import type { InvoicesActor } from "@/server/invoices/ports";

/**
 * FINANCE permission for the given action, and never a driver, whatever the matrix says.
 * The company comes from the session; ip and user agent go into the audit rows.
 */
export async function requireFinance(request: Request, deps: GuardDeps, action: PermissionAction): Promise<InvoicesActor> {
  const ctx = await requirePermission("FINANCE", action)(request, deps);
  if (ctx.role === "DRIVER") throw new ApiError(403, "FORBIDDEN");
  return { companyId: ctx.companyId, userId: ctx.userId, role: ctx.role, ...getRequestMeta(request) };
}
