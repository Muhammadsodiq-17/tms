import { earliest, loadExpirySummaries, NO_EXPIRY, type ExpirySummary } from "@/server/documents/expiry";
import { assertDeleted, notFound } from "@/server/domain/http";
import type { DomainDeps, DriverInput, DriverRecord, LinkedUser, ListQuery, Page } from "@/server/domain/ports";
import { ApiError } from "@/server/http";
import type { CreateDriverBody, UpdateDriverBody } from "./schema";

export interface DriverView {
  driver: DriverRecord;
  expiry: ExpirySummary;
}

async function withExpiry(deps: DomainDeps, companyId: string, drivers: DriverRecord[]): Promise<DriverView[]> {
  const licenseDates = new Map(drivers.map((driver) => [driver.id, driver.licenseExpiresAt] as const));
  const summaries = await loadExpirySummaries(deps, companyId, "driver", drivers.map((driver) => driver.id), licenseDates);
  return drivers.map((driver) => ({ driver, expiry: summaries.get(driver.id) ?? NO_EXPIRY }));
}

async function viewOf(deps: DomainDeps, companyId: string, driver: DriverRecord): Promise<DriverView> {
  const [view] = await withExpiry(deps, companyId, [driver]);
  if (view === undefined) throw new Error("expiry lookup returned nothing");
  return view;
}

/**
 * A driver can be linked to a User with role DRIVER of the same company. A user of another company
 * is reported exactly like a missing one (404), so ids cannot be probed across companies.
 */
async function assertLinkable(deps: DomainDeps, companyId: string, userId: string, driverId: string | null): Promise<void> {
  const user = await deps.users.findById(userId);
  if (user === null || user.companyId !== companyId) throw new ApiError(404, "USER_NOT_FOUND");
  if (user.role !== "DRIVER") throw new ApiError(400, "USER_NOT_DRIVER");
  const taken = await deps.drivers.findByUserId(companyId, userId);
  if (taken !== null && taken.id !== driverId) throw new ApiError(409, "USER_ALREADY_LINKED");
}

export function toDriverInput(body: CreateDriverBody): DriverInput {
  return {
    fullName: body.fullName,
    phone: body.phone,
    licenseNumber: body.licenseNumber ?? null,
    licenseExpiresAt: body.licenseExpiresAt ?? null,
    hireDate: body.hireDate ?? null,
    userId: body.userId ?? null,
    isActive: body.isActive ?? true,
    notes: body.notes ?? null,
  };
}

export async function listDrivers(deps: DomainDeps, companyId: string, query: ListQuery): Promise<Page<DriverView>> {
  const page = await deps.drivers.list(companyId, query);
  return { items: await withExpiry(deps, companyId, page.items), total: page.total };
}

export async function getDriver(deps: DomainDeps, companyId: string, id: string): Promise<DriverView> {
  const driver = await deps.drivers.findById(companyId, id);
  if (driver === null) throw notFound();
  return viewOf(deps, companyId, driver);
}

export async function createDriver(deps: DomainDeps, companyId: string, body: CreateDriverBody): Promise<DriverView> {
  if (body.userId !== undefined && body.userId !== null) await assertLinkable(deps, companyId, body.userId, null);
  return viewOf(deps, companyId, await deps.drivers.create(companyId, toDriverInput(body)));
}

export async function updateDriver(
  deps: DomainDeps,
  companyId: string,
  id: string,
  patch: UpdateDriverBody,
): Promise<DriverView> {
  const existing = await deps.drivers.findById(companyId, id);
  if (existing === null) throw notFound();
  if (patch.userId !== undefined && patch.userId !== null && patch.userId !== existing.userId) {
    await assertLinkable(deps, companyId, patch.userId, id);
  }
  const updated = await deps.drivers.update(companyId, id, patch);
  if (updated === null) throw notFound();
  return viewOf(deps, companyId, updated);
}

export async function deleteDriver(deps: DomainDeps, companyId: string, id: string): Promise<void> {
  assertDeleted(await deps.drivers.delete(companyId, id));
}

export function listLinkableUsers(deps: DomainDeps, companyId: string): Promise<LinkedUser[]> {
  return deps.drivers.listLinkableUsers(companyId);
}

export { earliest };