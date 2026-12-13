import { z } from "zod";
import type { AuditRecord } from "@/server/audit/port";
import { requireSuperadmin } from "@/server/auth/require-superadmin";
import { ApiError, assertSameOrigin, getRequestMeta, handle, jsonResponse, readJson } from "@/server/http";
import type { AdminDeps } from "./ports";

const PAGE_SIZE = 20;

const listQuery = z.object({
  q: z.string().trim().max(100).default(""),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

const actionBody = z.discriminatedUnion("action", [
  z.object({ action: z.literal("block"), reason: z.string().trim().min(3).max(500) }),
  z.object({ action: z.literal("unblock") }),
  z.object({ action: z.literal("changePlan"), planCode: z.string().min(1).max(50) }),
]);

export function listCompanies(request: Request, deps: AdminDeps): Promise<Response> {
  return handle(async () => {
    await requireSuperadmin(request, deps);
    const { q, page } = listQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
    const result = await deps.admin.list({ q, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE });
    return jsonResponse({ ...result, page, pageSize: PAGE_SIZE });
  });
}

export function getCompany(request: Request, id: string, deps: AdminDeps): Promise<Response> {
  return handle(async () => {
    await requireSuperadmin(request, deps);
    const company = await deps.admin.find(id);
    if (company === null) throw new ApiError(404, "NOT_FOUND");
    return jsonResponse({ company });
  });
}

export function updateCompany(request: Request, id: string, deps: AdminDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const { userId } = await requireSuperadmin(request, deps);
    const body = await readJson(request, actionBody);
    if ((await deps.admin.find(id)) === null) throw new ApiError(404, "NOT_FOUND");

    const audit = (action: string, after: AuditRecord["after"]): AuditRecord => ({
      companyId: id,
      actorId: userId,
      actorRole: "SUPERADMIN",
      action,
      entityType: "Company",
      entityId: id,
      after,
      ...getRequestMeta(request),
    });

    if (body.action === "changePlan") {
      const result = await deps.admin.changePlan(id, body.planCode, audit("ADMIN_PLAN_CHANGED", { planCode: body.planCode }));
      if (result !== "OK") throw new ApiError(409, result);
    } else {
      const active = body.action === "unblock";
      const record = active
        ? audit("ADMIN_COMPANY_UNBLOCKED", { isActive: true })
        : audit("ADMIN_COMPANY_BLOCKED", { isActive: false, reason: body.action === "block" ? body.reason : null });
      if (!(await deps.admin.setActive(id, active, record))) throw new ApiError(409, "NO_CHANGE");
    }
    return jsonResponse({ company: await deps.admin.find(id) });
  });
}