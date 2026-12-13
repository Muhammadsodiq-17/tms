import { DocumentMode } from "@prisma/client";
import { requirePermission } from "@/server/auth/guards";
import type { ComplianceDeps } from "@/server/compliance/ports";
import { assertSameOrigin, getRequestMeta, handle, jsonResponse, readJson } from "@/server/http";
import { REQUIRABLE_TYPES, loadPolicy, updatePolicy, updatePolicySchema } from "./policy";
import { requireWritable } from "@/server/plans/writable";

export function handleGetPolicy(request: Request, deps: ComplianceDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("SETTINGS", "VIEW")(request, deps);
    return jsonResponse({
      policy: await loadPolicy(deps, ctx.companyId),
      modes: Object.values(DocumentMode),
      requirableTypes: REQUIRABLE_TYPES,
    });
  });
}

export function handleUpdatePolicy(request: Request, deps: ComplianceDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("SETTINGS", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    const patch = await readJson(request, updatePolicySchema);
    const policy = await updatePolicy(
      deps,
      { companyId: ctx.companyId, userId: ctx.userId, role: ctx.role, ...getRequestMeta(request) },
      patch,
    );
    return jsonResponse({ policy });
  });
}