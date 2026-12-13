import type { VehicleKindRecord } from "@/server/domain/ports";
import { requirePermission } from "@/server/auth/guards";
import { parseId, parseListQuery } from "@/server/domain/http";
import type { DomainDeps } from "@/server/domain/ports";
import { assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import { createKindSchema, updateKindSchema } from "./schema";
import { createKind, deleteKind, listKinds, updateKind } from "./service";
import { requireWritable } from "@/server/plans/writable";

const kindJson = (kind: VehicleKindRecord) => ({
  id: kind.id,
  code: kind.code,
  name: kind.name,
  nameRu: kind.nameRu,
  nameEn: kind.nameEn,
  sortOrder: kind.sortOrder,
  isActive: kind.isActive,
});

// Reading kinds is part of working with vehicles; changing them is company configuration (SETTINGS).
export function handleListVehicleKinds(request: Request, deps: DomainDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("VEHICLES", "VIEW")(request, deps);
    const kinds = await listKinds(deps, ctx.companyId, parseListQuery(request).status);
    return jsonResponse({ items: kinds.map(kindJson), total: kinds.length });
  });
}

export function handleCreateVehicleKind(request: Request, deps: DomainDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("SETTINGS", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    const body = await readJson(request, createKindSchema);
    return jsonResponse({ kind: kindJson(await createKind(deps, ctx.companyId, body)) }, 201);
  });
}

export function handleUpdateVehicleKind(request: Request, deps: DomainDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("SETTINGS", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    const recordId = parseId(id);
    const patch = await readJson(request, updateKindSchema);
    return jsonResponse({ kind: kindJson(await updateKind(deps, ctx.companyId, recordId, patch)) });
  });
}

export function handleDeleteVehicleKind(request: Request, deps: DomainDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("SETTINGS", "DELETE")(request, deps);
    await requireWritable(request, deps, ctx);
    await deleteKind(deps, ctx.companyId, parseId(id));
    return jsonResponse({ ok: true });
  });
}