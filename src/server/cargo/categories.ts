import type { ActiveFilter } from "@/server/domain/ports";
import type { CategoryRecord, ComplianceDeps } from "@/server/compliance/ports";
import { assertDeleted, notFound } from "@/server/domain/http";
import { ApiError } from "@/server/http";
import { KIND_CODE_PATTERN, deriveKindCode } from "@/server/vehicle-kinds/schema";
import type { CreateCategoryBody, UpdateCategoryBody } from "./schema";

export function listCategories(deps: ComplianceDeps, companyId: string, status: ActiveFilter): Promise<CategoryRecord[]> {
  return deps.cargo.listCategories(companyId, status);
}

/** A new restricted category starts with no rules, so no vehicle kind may carry it until the matrix allows it. */
export function createCategory(deps: ComplianceDeps, companyId: string, body: CreateCategoryBody): Promise<CategoryRecord> {
  const code = body.code ?? deriveKindCode(body.name);
  if (!KIND_CODE_PATTERN.test(code)) throw new ApiError(400, "INVALID_CODE");
  return deps.cargo.createCategory(companyId, {
    code,
    name: body.name,
    nameRu: body.nameRu ?? null,
    nameEn: body.nameEn ?? null,
    isUnrestricted: body.isUnrestricted ?? false,
    sortOrder: body.sortOrder ?? 100,
    isActive: body.isActive ?? true,
  });
}

export async function updateCategory(
  deps: ComplianceDeps,
  companyId: string,
  id: string,
  patch: UpdateCategoryBody,
): Promise<CategoryRecord> {
  const category = await deps.cargo.updateCategory(companyId, id, patch);
  if (category === null) throw notFound();
  return category;
}

/** Categories that orders use cannot be deleted (409); archive them instead. */
export async function deleteCategory(deps: ComplianceDeps, companyId: string, id: string): Promise<void> {
  assertDeleted(await deps.cargo.deleteCategory(companyId, id));
}