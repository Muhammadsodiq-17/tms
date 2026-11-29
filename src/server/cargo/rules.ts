import { buildDefaultCargoRules } from "@/lib/defaults";
import type { Actor, CategoryRecord, ComplianceDeps, RuleCell } from "@/server/compliance/ports";
import { ApiError } from "@/server/http";
import type { AuditJson } from "@/server/ports";

export interface CarryDecision {
  allowed: boolean;
  reason: "UNRESTRICTED" | "ALLOWED" | "NOT_ALLOWED" | "NO_RULE";
}

/** Unrestricted categories always pass. A restricted category with no rule row is NOT allowed. */
export async function explainCarry(
  deps: Pick<ComplianceDeps, "cargo">,
  companyId: string,
  categoryId: string,
  vehicleKindId: string,
): Promise<CarryDecision> {
  const facts = await deps.cargo.carryFacts(companyId, categoryId, vehicleKindId);
  if (facts.category === null) throw new ApiError(404, "CATEGORY_NOT_FOUND");
  if (!facts.kindExists) throw new ApiError(404, "KIND_NOT_FOUND");
  if (facts.category.isUnrestricted) return { allowed: true, reason: "UNRESTRICTED" };
  if (facts.allowed === null) return { allowed: false, reason: "NO_RULE" };
  return { allowed: facts.allowed, reason: facts.allowed ? "ALLOWED" : "NOT_ALLOWED" };
}

export async function canCarry(
  deps: Pick<ComplianceDeps, "cargo">,
  companyId: string,
  categoryId: string,
  vehicleKindId: string,
): Promise<boolean> {
  return (await explainCarry(deps, companyId, categoryId, vehicleKindId)).allowed;
}

export interface MatrixKind {
  id: string;
  code: string;
  name: string;
  nameRu: string | null;
  nameEn: string | null;
  isActive: boolean;
}
export interface MatrixView {
  categories: CategoryRecord[];
  kinds: MatrixKind[];
  cells: RuleCell[];
}

export async function loadMatrix(deps: ComplianceDeps, companyId: string): Promise<MatrixView> {
  const [categories, kinds, cells] = await Promise.all([
    deps.cargo.listCategories(companyId, "all"),
    deps.vehicleKinds.list(companyId, "all"),
    deps.cargo.listRules(companyId),
  ]);
  return {
    categories,
    kinds: kinds.map((kind) => ({
      id: kind.id,
      code: kind.code,
      name: kind.name,
      nameRu: kind.nameRu,
      nameEn: kind.nameEn,
      isActive: kind.isActive,
    })),
    cells,
  };
}

export interface RuleUpdateResult {
  changed: number;
}

const cellKey = (cell: { categoryId: string; kindId: string }): string => `${cell.categoryId}|${cell.kindId}`;

/**
 * The whole batch is validated first (nothing is applied if one cell is bad); only cells that really change
 * are written, together with one audit entry. Foreign ids look like missing ones (404).
 */
export async function updateRules(
  deps: ComplianceDeps,
  actor: Actor,
  changes: readonly RuleCell[],
  action = "cargo.rules.update",
): Promise<RuleUpdateResult> {
  const matrix = await loadMatrix(deps, actor.companyId);
  const categories = new Map(matrix.categories.map((category) => [category.id, category] as const));
  const kinds = new Map(matrix.kinds.map((kind) => [kind.id, kind] as const));
  const current = new Map(matrix.cells.map((cell) => [cellKey(cell), cell.allowed] as const));

  const seen = new Set<string>();
  const effective: RuleCell[] = [];
  for (const change of changes) {
    const category = categories.get(change.categoryId);
    if (category === undefined) throw new ApiError(404, "CATEGORY_NOT_FOUND");
    if (!kinds.has(change.kindId)) throw new ApiError(404, "KIND_NOT_FOUND");
    if (category.isUnrestricted) throw new ApiError(400, "CATEGORY_UNRESTRICTED");
    const key = cellKey(change);
    if (seen.has(key)) throw new ApiError(400, "DUPLICATE_CELL");
    seen.add(key);
    if ((current.get(key) ?? false) !== change.allowed) effective.push(change);
  }
  if (effective.length === 0) return { changed: 0 };

  const describe = (cell: RuleCell, allowed: boolean): AuditJson => ({
    category: categories.get(cell.categoryId)?.code ?? cell.categoryId,
    kind: kinds.get(cell.kindId)?.code ?? cell.kindId,
    allowed,
  });
  await deps.cargo.saveRules(actor.companyId, effective, {
    companyId: actor.companyId,
    actorId: actor.userId,
    actorRole: actor.role,
    action,
    entityType: "CargoVehicleRule",
    entityId: null,
    before: effective.map((cell) => describe(cell, current.get(cellKey(cell)) ?? false)),
    after: effective.map((cell) => describe(cell, cell.allowed)),
    ip: actor.ip,
    userAgent: actor.userAgent,
  });
  return { changed: effective.length };
}

/**
 * Restores the built-in rules for the built-in categories and vehicle kinds (matched by code).
 * Categories and kinds the company added itself, and unrestricted categories, are left alone.
 */
export async function resetRules(deps: ComplianceDeps, actor: Actor): Promise<RuleUpdateResult> {
  const matrix = await loadMatrix(deps, actor.companyId);
  const categoryByCode = new Map(matrix.categories.filter((category) => !category.isUnrestricted).map((category) => [category.code, category.id] as const));
  const kindByCode = new Map(matrix.kinds.map((kind) => [kind.code, kind.id] as const));
  const desired: RuleCell[] = [];
  for (const rule of buildDefaultCargoRules()) {
    const categoryId = categoryByCode.get(rule.categoryCode);
    const kindId = kindByCode.get(rule.kindCode);
    if (categoryId !== undefined && kindId !== undefined) desired.push({ categoryId, kindId, allowed: rule.allowed });
  }
  return updateRules(deps, actor, desired, "cargo.rules.reset");
}