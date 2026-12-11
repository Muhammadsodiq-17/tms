import { assertDeleted, notFound } from "@/server/domain/http";
import type { Page } from "@/server/domain/ports";
import { ApiError } from "@/server/http";
import type { InventoryDeps, ItemInput, ItemListQuery, ItemRecord, MovementRecord } from "./ports";
import { parseCost, type MovementBody } from "./schema";

const DAY_MS = 86_400_000;
const MOVEMENT_LIMIT = 100;

export interface ItemView extends ItemRecord {
  lowStock: boolean;
}

export function isLowStock(item: Pick<ItemRecord, "quantityOnHand" | "minQuantity">): boolean {
  return item.minQuantity > 0 && item.quantityOnHand <= item.minQuantity;
}

const viewOf = (item: ItemRecord): ItemView => ({ ...item, lowStock: isLowStock(item) });

async function assertAddOn(deps: InventoryDeps, companyId: string): Promise<void> {
  if (!(await deps.hasFeature(companyId, "inventory"))) {
    throw new ApiError(403, "ADDON_REQUIRED", { addOn: "INVENTORY" });
  }
}

export async function listItems(deps: InventoryDeps, companyId: string, query: ItemListQuery): Promise<Page<ItemView>> {
  await assertAddOn(deps, companyId);
  const page = await deps.inventory.list(companyId, query);
  return { items: page.items.map(viewOf), total: page.total };
}

export async function getItem(
  deps: InventoryDeps,
  companyId: string,
  id: string,
): Promise<{ item: ItemView; movements: MovementRecord[] }> {
  await assertAddOn(deps, companyId);
  const item = await deps.inventory.findById(companyId, id);
  if (item === null) throw notFound();
  return { item: viewOf(item), movements: await deps.inventory.movements(companyId, id, MOVEMENT_LIMIT) };
}

export async function createItem(deps: InventoryDeps, companyId: string, input: ItemInput): Promise<ItemView> {
  await assertAddOn(deps, companyId);
  return viewOf(await deps.inventory.create(companyId, input));
}

export async function updateItem(
  deps: InventoryDeps,
  companyId: string,
  id: string,
  patch: Partial<ItemInput>,
): Promise<ItemView> {
  await assertAddOn(deps, companyId);
  const updated = await deps.inventory.update(companyId, id, patch);
  if (updated === null) throw notFound();
  return viewOf(updated);
}

export async function deleteItem(deps: InventoryDeps, companyId: string, id: string): Promise<void> {
  await assertAddOn(deps, companyId);
  assertDeleted(await deps.inventory.delete(companyId, id));
}

export async function recordMovement(
  deps: InventoryDeps,
  companyId: string,
  itemId: string,
  body: MovementBody,
): Promise<{ item: ItemView; movement: MovementRecord }> {
  await assertAddOn(deps, companyId);
  const item = await deps.inventory.findById(companyId, itemId);
  if (item === null) throw notFound();
  if (!item.isActive) throw new ApiError(409, "ITEM_ARCHIVED");

  const vehicleId = body.vehicleId ?? null;
  if (vehicleId !== null && (await deps.vehicles.findById(companyId, vehicleId)) === null) {
    throw new ApiError(404, "VEHICLE_NOT_FOUND");
  }
  const occurredAt = body.occurredAt ?? deps.now();
  // One day of slack covers time zones ahead of UTC.
  if (occurredAt.getTime() > deps.now().getTime() + DAY_MS) throw new ApiError(400, "FUTURE_DATE");

  let unitCostMinor: bigint | null = null;
  if (body.unitCost !== undefined && body.unitCost !== "") {
    unitCostMinor = parseCost(body.unitCost, item.currency);
    if (unitCostMinor === null) throw new ApiError(400, "INVALID_AMOUNT");
  }

  const result = await deps.inventory.applyMovement(companyId, {
    itemId,
    type: body.type,
    quantityDelta: body.type === "OUT" ? -body.quantity : body.quantity,
    unitCostMinor,
    currency: unitCostMinor === null ? null : item.currency,
    vehicleId,
    note: body.note ?? null,
    occurredAt,
  });
  if (result.status === "not_found") throw notFound();
  if (result.status === "insufficient") throw new ApiError(409, "INSUFFICIENT_STOCK", { onHand: result.onHand });
  if (result.status === "too_large") throw new ApiError(409, "QUANTITY_TOO_LARGE", { onHand: result.onHand });
  return { item: viewOf(result.item), movement: result.movement };
}