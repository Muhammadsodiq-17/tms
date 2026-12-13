import { requirePermission, type AuthContext } from "@/server/auth/guards";
import type { Actor, CategoryRecord, ComplianceDeps } from "@/server/compliance/ports";
import { parseId, parseListQuery } from "@/server/domain/http";
import { assertSameOrigin, getRequestMeta, handle, jsonResponse, readJson } from "@/server/http";
import { createCategory, deleteCategory, listCategories, updateCategory } from "./categories";
import { loadMatrix, resetRules, updateRules, type MatrixView } from "./rules";
import { createCategorySchema, updateCategorySchema, updateRulesSchema } from "./schema";
import { requireWritable } from "@/server/plans/writable";

const categoryJson = (category: CategoryRecord) => ({
  id: category.id,
  code: category.code,
  name: category.name,
  nameRu: category.nameRu,
  nameEn: category.nameEn,
  isUnrestricted: category.isUnrestricted,
  sortOrder: category.sortOrder,
  isActive: category.isActive,
});

const matrixJson = (matrix: MatrixView) => ({
  categories: matrix.categories.map(categoryJson),
  kinds: matrix.kinds,
  cells: matrix.cells,
});

const actorOf = (ctx: AuthContext, request: Request): Actor => ({
  companyId: ctx.companyId,
  userId: ctx.userId,
  role: ctx.role,
  ...getRequestMeta(request),
});

// Reading the matrix needs SETTINGS VIEW; every change needs SETTINGS EDIT (delete needs SETTINGS DELETE).
export function handleGetRules(request: Request, deps: ComplianceDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("SETTINGS", "VIEW")(request, deps);
    return jsonResponse(matrixJson(await loadMatrix(deps, ctx.companyId)));
  });
}

export function handleUpdateRules(request: Request, deps: ComplianceDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("SETTINGS", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    const body = await readJson(request, updateRulesSchema);
    const actor = actorOf(ctx, request);
    const result = "reset" in body ? await resetRules(deps, actor) : await updateRules(deps, actor, body.changes);
    return jsonResponse({ changed: result.changed, matrix: matrixJson(await loadMatrix(deps, ctx.companyId)) });
  });
}

export function handleListCategories(request: Request, deps: ComplianceDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("SETTINGS", "VIEW")(request, deps);
    const items = await listCategories(deps, ctx.companyId, parseListQuery(request).status);
    return jsonResponse({ items: items.map(categoryJson), total: items.length });
  });
}

export function handleCreateCategory(request: Request, deps: ComplianceDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("SETTINGS", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    const body = await readJson(request, createCategorySchema);
    const category = await createCategory(deps, ctx.companyId, body);
    await deps.audit.write({
      companyId: ctx.companyId,
      actorId: ctx.userId,
      actorRole: ctx.role,
      action: "cargo.category.create",
      entityType: "CargoCategory",
      entityId: category.id,
      after: { code: category.code, isUnrestricted: category.isUnrestricted },
      ...getRequestMeta(request),
    });
    return jsonResponse({ category: categoryJson(category) }, 201);
  });
}

export function handleUpdateCategory(request: Request, deps: ComplianceDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("SETTINGS", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    const recordId = parseId(id);
    const patch = await readJson(request, updateCategorySchema);
    const category = await updateCategory(deps, ctx.companyId, recordId, patch);
    await deps.audit.write({
      companyId: ctx.companyId,
      actorId: ctx.userId,
      actorRole: ctx.role,
      action: "cargo.category.update",
      entityType: "CargoCategory",
      entityId: category.id,
      after: { code: category.code, isUnrestricted: category.isUnrestricted, isActive: category.isActive },
      ...getRequestMeta(request),
    });
    return jsonResponse({ category: categoryJson(category) });
  });
}

export function handleDeleteCategory(request: Request, deps: ComplianceDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("SETTINGS", "DELETE")(request, deps);
    await requireWritable(request, deps, ctx);
    const recordId = parseId(id);
    await deleteCategory(deps, ctx.companyId, recordId);
    await deps.audit.write({
      companyId: ctx.companyId,
      actorId: ctx.userId,
      actorRole: ctx.role,
      action: "cargo.category.delete",
      entityType: "CargoCategory",
      entityId: recordId,
      ...getRequestMeta(request),
    });
    return jsonResponse({ ok: true });
  });
}