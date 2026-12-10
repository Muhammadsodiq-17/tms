import { requirePermission } from "@/server/auth/guards";
import { isoDay } from "@/server/domain/fields";
import { parseId, parseListQuery } from "@/server/domain/http";
import type { DomainDeps } from "@/server/domain/ports";
import { assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import { expiryJson } from "@/server/vehicles/handlers";
import { createDriverSchema, updateDriverSchema } from "./schema";
import {
  createDriver,
  deleteDriver,
  getDriver,
  listDrivers,
  listLinkableUsers,
  updateDriver,
  type DriverView,
} from "./service";
import { requireWritable } from "@/server/plans/writable";

function driverJson({ driver, expiry }: DriverView) {
  return {
    id: driver.id,
    fullName: driver.fullName,
    phone: driver.phone,
    licenseNumber: driver.licenseNumber,
    licenseExpiresAt: isoDay(driver.licenseExpiresAt),
    hireDate: isoDay(driver.hireDate),
    isActive: driver.isActive,
    notes: driver.notes,
    user: driver.user,
    expiry: expiryJson(expiry),
  };
}

export function handleListDrivers(request: Request, deps: DomainDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("DRIVERS", "VIEW")(request, deps);
    const page = await listDrivers(deps, ctx.companyId, parseListQuery(request));
    return jsonResponse({ items: page.items.map(driverJson), total: page.total });
  });
}

export function handleGetDriver(request: Request, deps: DomainDeps, id: string): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("DRIVERS", "VIEW")(request, deps);
    return jsonResponse({ driver: driverJson(await getDriver(deps, ctx.companyId, parseId(id))) });
  });
}

export function handleCreateDriver(request: Request, deps: DomainDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("DRIVERS", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    const body = await readJson(request, createDriverSchema);
    return jsonResponse({ driver: driverJson(await createDriver(deps, ctx.companyId, body)) }, 201);
  });
}

export function handleUpdateDriver(request: Request, deps: DomainDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("DRIVERS", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    const recordId = parseId(id);
    const patch = await readJson(request, updateDriverSchema);
    return jsonResponse({ driver: driverJson(await updateDriver(deps, ctx.companyId, recordId, patch)) });
  });
}

export function handleDeleteDriver(request: Request, deps: DomainDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("DRIVERS", "DELETE")(request, deps);
    await requireWritable(request, deps, ctx);
    await deleteDriver(deps, ctx.companyId, parseId(id));
    return jsonResponse({ ok: true });
  });
}

export function handleLinkableUsers(request: Request, deps: DomainDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("DRIVERS", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    return jsonResponse({ items: await listLinkableUsers(deps, ctx.companyId) });
  });
}
