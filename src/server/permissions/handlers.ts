import { Role } from "@prisma/client";
import { z } from "zod";
import { requireOwner } from "@/server/auth/guards";
import { ApiError, assertSameOrigin, getRequestMeta, handle, jsonResponse, readJson, zEnum } from "@/server/http";
import type { AppDeps, AuditJson, PermissionCell } from "@/server/ports";
import { PERMISSION_ACTIONS, PERMISSION_AREAS, TENANT_ROLES } from "./defaults";
import { requireWritable } from "@/server/plans/writable";

const MAX_CHANGES = TENANT_ROLES.length * PERMISSION_AREAS.length * PERMISSION_ACTIONS.length;

const cellSchema = z
  .object({
    role: zEnum(Object.values(Role)),
    area: zEnum(PERMISSION_AREAS),
    action: zEnum(PERMISSION_ACTIONS),
    allowed: z.boolean(),
  })
  .strict();

const updateSchema = z.object({ changes: z.array(cellSchema).min(1).max(MAX_CHANGES) }).strict();

function cellKey(cell: Pick<PermissionCell, "role" | "area" | "action">): string {
  return `${cell.role}|${cell.area}|${cell.action}`;
}

function describeCell(cell: PermissionCell): AuditJson {
  return { role: cell.role, area: cell.area, action: cell.action, allowed: cell.allowed };
}

/** OWNER only. The company comes from the session; the body cannot name one. */
export function handleGetPermissions(request: Request, deps: AppDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requireOwner(request, deps);
    const matrix = await deps.engine.loadMatrix(ctx.companyId);
    return jsonResponse({
      roles: TENANT_ROLES,
      areas: PERMISSION_AREAS,
      actions: PERMISSION_ACTIONS,
      matrix,
    });
  });
}

/**
 * OWNER only. The whole request is rejected if it touches an OWNER row, so a batch is never
 * half-applied. Only cells that really change are written, together with one AuditLog entry,
 * and the cached matrix is invalidated afterwards.
 */
export function handleUpdatePermissions(request: Request, deps: AppDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requireOwner(request, deps);
    await requireWritable(request, deps, ctx);
    const body = await readJson(request, updateSchema);

    const seen = new Set<string>();
    for (const change of body.changes) {
      if (change.role === "OWNER") throw new ApiError(400, "OWNER_READ_ONLY");
      if (change.role === "SUPERADMIN") throw new ApiError(400, "INVALID_ROLE");
      const key = cellKey(change);
      if (seen.has(key)) throw new ApiError(400, "DUPLICATE_CELL");
      seen.add(key);
    }

    const current = await deps.engine.loadMatrix(ctx.companyId);
    const currentByKey = new Map(current.map((row) => [cellKey(row), row.allowed] as const));
    const effective: PermissionCell[] = body.changes.filter((change) => currentByKey.get(cellKey(change)) !== change.allowed);

    if (effective.length === 0) return jsonResponse({ changed: 0, matrix: current });

    const before = effective.map((change) => describeCell({ ...change, allowed: currentByKey.get(cellKey(change)) ?? false }));
    const after = effective.map(describeCell);

    await deps.permissions.applyChanges(ctx.companyId, effective, {
      companyId: ctx.companyId,
      actorId: ctx.userId,
      actorRole: ctx.role,
      action: "permissions.update",
      entityType: "RolePermission",
      entityId: null,
      before,
      after,
      ...getRequestMeta(request),
    });
    await deps.engine.invalidate(ctx.companyId);

    return jsonResponse({ changed: effective.length, matrix: await deps.engine.loadMatrix(ctx.companyId) });
  });
}