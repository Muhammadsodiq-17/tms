import { assertDeleted, notFound } from "@/server/domain/http";
import type { ActiveFilter, DomainDeps, VehicleKindRecord } from "@/server/domain/ports";
import { ApiError } from "@/server/http";
import { KIND_CODE_PATTERN, deriveKindCode, type CreateKindBody, type UpdateKindBody } from "./schema";

export function listKinds(deps: DomainDeps, companyId: string, status: ActiveFilter): Promise<VehicleKindRecord[]> {
  return deps.vehicleKinds.list(companyId, status);
}

export async function createKind(deps: DomainDeps, companyId: string, body: CreateKindBody): Promise<VehicleKindRecord> {
  const code = body.code ?? deriveKindCode(body.name);
  if (!KIND_CODE_PATTERN.test(code)) throw new ApiError(400, "INVALID_CODE");
  return deps.vehicleKinds.create(companyId, {
    code,
    name: body.name,
    nameRu: body.nameRu ?? null,
    nameEn: body.nameEn ?? null,
    sortOrder: body.sortOrder ?? 100,
    isActive: body.isActive ?? true,
  });
}

export async function updateKind(
  deps: DomainDeps,
  companyId: string,
  id: string,
  patch: UpdateKindBody,
): Promise<VehicleKindRecord> {
  const kind = await deps.vehicleKinds.update(companyId, id, patch);
  if (kind === null) throw notFound();
  return kind;
}

/** Kinds that vehicles still use cannot be deleted (409); archive them instead. */
export async function deleteKind(deps: DomainDeps, companyId: string, id: string): Promise<void> {
  assertDeleted(await deps.vehicleKinds.delete(companyId, id));
}