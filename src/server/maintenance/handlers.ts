import { minorToJson } from "@/lib/money";
import { requirePermission } from "@/server/auth/guards";
import { isoDay } from "@/server/domain/fields";
import { parseId } from "@/server/domain/http";
import { assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import type { EntitlementRepo } from "@/server/plans/ports";
import { requireWritable } from "@/server/plans/writable";
import type { MaintenanceDeps, MaintenanceEntry } from "./ports";
import { clearReminderSchema, createMaintenanceSchema } from "./schema";
import { addMaintenance, clearReminder, listMaintenance, removeMaintenance } from "./service";

/** Entitlements are required here, because requireWritable does nothing without them. */
export type MaintenanceHandlerDeps = MaintenanceDeps & { readonly entitlements: EntitlementRepo };

function entryJson(entry: MaintenanceEntry) {
  return {
    id: entry.id,
    vehicleId: entry.vehicleId,
    type: entry.type,
    description: entry.description,
    performedAt: isoDay(entry.performedAt),
    odometerKm: entry.odometerKm,
    costMinor: minorToJson(entry.costMinor),
    currency: entry.currency,
    vendor: entry.vendor,
    nextDueAt: isoDay(entry.nextDueAt),
    nextDueOdometerKm: entry.nextDueOdometerKm,
  };
}

export function handleListMaintenance(
  request: Request,
  deps: MaintenanceHandlerDeps,
  vehicleId: string,
): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("VEHICLES", "VIEW")(request, deps);
    const result = await listMaintenance(deps, ctx.companyId, parseId(vehicleId));
    return jsonResponse({
      items: result.items.map(entryJson),
      reminders: result.reminders.map((item) => ({ ...item, nextDueAt: isoDay(item.nextDueAt) })),
    });
  });
}

export function handleCreateMaintenance(
  request: Request,
  deps: MaintenanceHandlerDeps,
  vehicleId: string,
): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("VEHICLES", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    const id = parseId(vehicleId);
    const body = await readJson(request, createMaintenanceSchema);
    return jsonResponse({ record: entryJson(await addMaintenance(deps, ctx.companyId, id, body)) }, 201);
  });
}

export function handleClearReminder(
  request: Request,
  deps: MaintenanceHandlerDeps,
  vehicleId: string,
  recordId: string,
): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("VEHICLES", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    await readJson(request, clearReminderSchema);
    await clearReminder(deps, ctx.companyId, parseId(vehicleId), parseId(recordId));
    return jsonResponse({ ok: true });
  });
}

export function handleDeleteMaintenance(
  request: Request,
  deps: MaintenanceHandlerDeps,
  vehicleId: string,
  recordId: string,
): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("VEHICLES", "DELETE")(request, deps);
    await requireWritable(request, deps, ctx);
    await removeMaintenance(deps, ctx.companyId, parseId(vehicleId), parseId(recordId));
    return jsonResponse({ ok: true });
  });
}