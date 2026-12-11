import { minorToJson } from "@/lib/money";
import { requirePermission } from "@/server/auth/guards";
import { isoDay } from "@/server/domain/fields";
import { parseId, parseListQuery } from "@/server/domain/http";
import { assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import type { EntitlementRepo } from "@/server/plans/ports";
import { requireWritable } from "@/server/plans/writable";
import type { InventoryDeps, MovementRecord } from "./ports";
import { createItemSchema, movementSchema, updateItemSchema } from "./schema";
import { createItem, deleteItem, getItem, listItems, recordMovement, updateItem, type ItemView } from "./service";

/** Entitlements are required here, because requireWritable does nothing without them. */
export type InventoryHandlerDeps = InventoryDeps & { readonly entitlements: EntitlementRepo };

function itemJson(item: ItemView) {
  return { ...item, unitCostMinor: minorToJson(item.unitCostMinor) };
}

function movementJson(movement: MovementRecord) {
  return {
    id: movement.id,
    type: movement.type,
    quantityDelta: movement.quantityDelta,
    unitCostMinor: movement.unitCostMinor === null ? null : minorToJson(movement.unitCostMinor),
    currency: movement.currency,
    vehicleId: movement.vehicleId,
    note: movement.note,
    occurredAt: isoDay(movement.occurredAt),
  };
}

export function handleListItems(request: Request, deps: InventoryHandlerDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("INVENTORY", "VIEW")(request, deps);
    const lowOnly = new URL(request.url).searchParams.get("low") === "1";
    const page = await listItems(deps, ctx.companyId, { ...parseListQuery(request), lowOnly });
    return jsonResponse({ items: page.items.map(itemJson), total: page.total });
  });
}

export function handleGetItem(request: Request, deps: InventoryHandlerDeps, id: string): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("INVENTORY", "VIEW")(request, deps);
    const { item, movements } = await getItem(deps, ctx.companyId, parseId(id));
    return jsonResponse({ item: itemJson(item), movements: movements.map(movementJson) });
  });
}

export function handleCreateItem(request: Request, deps: InventoryHandlerDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("INVENTORY", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    const input = await readJson(request, createItemSchema);
    return jsonResponse({ item: itemJson(await createItem(deps, ctx.companyId, input)) }, 201);
  });
}

export function handleUpdateItem(request: Request, deps: InventoryHandlerDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("INVENTORY", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    const itemId = parseId(id);
    const patch = await readJson(request, updateItemSchema);
    return jsonResponse({ item: itemJson(await updateItem(deps, ctx.companyId, itemId, patch)) });
  });
}

export function handleDeleteItem(request: Request, deps: InventoryHandlerDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("INVENTORY", "DELETE")(request, deps);
    await requireWritable(request, deps, ctx);
    await deleteItem(deps, ctx.companyId, parseId(id));
    return jsonResponse({ ok: true });
  });
}

export function handleCreateMovement(request: Request, deps: InventoryHandlerDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("INVENTORY", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    const itemId = parseId(id);
    const body = await readJson(request, movementSchema);
    const { item, movement } = await recordMovement(deps, ctx.companyId, itemId, body);
    return jsonResponse({ item: itemJson(item), movement: movementJson(movement) }, 201);
  });
}