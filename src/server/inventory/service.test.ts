import { describe, expect, it } from "vitest";
import { createDomainWorld } from "../../../tests/helpers/domain";
import { MAX_QUANTITY, type InventoryDeps, type InventoryRepo, type ItemRecord, type MovementRecord } from "./ports";
import { createItemSchema, movementSchema, updateItemSchema } from "./schema";
import { createItem, deleteItem, getItem, isLowStock, listItems, recordMovement, updateItem } from "./service";

function memoryInventory() {
  const items: Array<ItemRecord & { companyId: string }> = [];
  const moves: Array<MovementRecord & { companyId: string }> = [];
  const find = (companyId: string, id: string) => items.find((item) => item.companyId === companyId && item.id === id);
  const repo: InventoryRepo = {
    async list(companyId, query) {
      const rows = items.filter((item) => item.companyId === companyId && (!query.lowOnly || isLowStock(item)));
      return { items: rows, total: rows.length };
    },
    async findById(companyId, id) {
      const item = find(companyId, id);
      return item === undefined ? null : { ...item };
    },
    async create(companyId, input) {
      const item = { ...input, companyId, id: `item-${items.length + 1}`, quantityOnHand: 0 };
      items.push(item);
      return { ...item };
    },
    async update(companyId, id, patch) {
      const item = find(companyId, id);
      if (item === undefined) return null;
      Object.assign(item, patch);
      return { ...item };
    },
    async delete(companyId, id) {
      const index = items.findIndex((item) => item.companyId === companyId && item.id === id);
      if (index === -1) return "not_found";
      if (moves.some((move) => move.itemId === id)) return "in_use";
      items.splice(index, 1);
      return "deleted";
    },
    async movements(companyId, itemId, limit) {
      return moves
        .filter((move) => move.companyId === companyId && move.itemId === itemId)
        .reverse()
        .slice(0, limit);
    },
    async applyMovement(companyId, movement) {
      const item = find(companyId, movement.itemId);
      if (item === undefined) return { status: "not_found" };
      const next = item.quantityOnHand + movement.quantityDelta;
      if (next < 0) return { status: "insufficient", onHand: item.quantityOnHand };
      if (next > MAX_QUANTITY) return { status: "too_large", onHand: item.quantityOnHand };
      item.quantityOnHand = next;
      const row = { ...movement, companyId, id: `move-${moves.length + 1}` };
      moves.push(row);
      return { status: "ok", item: { ...item }, movement: row };
    },
  };
  return { repo, items, moves };
}

const ALL = { q: null, status: "all" as const, limit: 50, offset: 0, lowOnly: false };
const input = createItemSchema.parse({ sku: "oil-5w30", name: "Motor moyi", currency: "UZS", minQuantity: 5 });
const move = (type: "IN" | "OUT" | "ADJUSTMENT", quantity: number | string, extra: Record<string, unknown> = {}) =>
  movementSchema.parse({ type, quantity, ...(type === "ADJUSTMENT" ? { note: "Sanoq" } : {}), ...extra });

async function setup() {
  const world = createDomainWorld();
  const store = memoryInventory();
  const enabled = new Set<string>();
  const deps: InventoryDeps = {
    ...world.deps,
    inventory: store.repo,
    hasFeature: async (companyId) => enabled.has(companyId),
  };
  const a = await world.makeCompany("A", "+998901110001");
  const b = await world.makeCompany("B", "+998902220001");
  enabled.add(a.companyId);
  enabled.add(b.companyId);
  const kindB = world.addKind(b.companyId, "TRUCK");
  const foreignVehicle = world.addVehicle(b.companyId, kindB.id, "01B333BB");
  return { deps, store, enabled, a: a.companyId, b: b.companyId, foreignVehicle };
}

describe("INVENTORY add-on gate", () => {
  it("refuses every operation without the add-on and changes nothing", async () => {
    const { deps, store, enabled, a } = await setup();
    const item = await createItem(deps, a, input);
    enabled.delete(a);
    const calls = [
      () => listItems(deps, a, ALL),
      () => getItem(deps, a, item.id),
      () => createItem(deps, a, input),
      () => updateItem(deps, a, item.id, { name: "X" }),
      () => deleteItem(deps, a, item.id),
      () => recordMovement(deps, a, item.id, move("IN", 1)),
    ];
    for (const call of calls) {
      await expect(call()).rejects.toMatchObject({ status: 403, code: "ADDON_REQUIRED" });
    }
    expect(store.items).toHaveLength(1);
    expect(store.items[0]).toMatchObject({ name: "Motor moyi", quantityOnHand: 0 });
    expect(store.moves).toHaveLength(0);
  });
});

describe("stock level", () => {
  it("follows in, out and adjustment movements", async () => {
    const { deps, a } = await setup();
    const { id } = await createItem(deps, a, input);
    await recordMovement(deps, a, id, move("IN", 20));
    await recordMovement(deps, a, id, move("OUT", 8));
    const { item, movement } = await recordMovement(deps, a, id, move("ADJUSTMENT", "-2"));
    expect(item).toMatchObject({ quantityOnHand: 10, lowStock: false });
    expect(movement.quantityDelta).toBe(-2);
  });

  it("never goes negative", async () => {
    const { deps, store, a } = await setup();
    const { id } = await createItem(deps, a, input);
    await recordMovement(deps, a, id, move("IN", 3));
    for (const body of [move("OUT", 4), move("ADJUSTMENT", -4)]) {
      await expect(recordMovement(deps, a, id, body)).rejects.toMatchObject({
        status: 409,
        code: "INSUFFICIENT_STOCK",
      });
    }
    expect(store.moves).toHaveLength(1);
    expect((await recordMovement(deps, a, id, move("OUT", 3))).item.quantityOnHand).toBe(0);
  });

  it("flags low stock at the minimum, and never without a minimum", async () => {
    const { deps, a } = await setup();
    const { id } = await createItem(deps, a, input);
    expect((await recordMovement(deps, a, id, move("IN", 6))).item.lowStock).toBe(false);
    expect((await recordMovement(deps, a, id, move("OUT", 1))).item.lowStock).toBe(true);
    expect(isLowStock({ quantityOnHand: 0, minQuantity: 0 })).toBe(false);
  });

  it("blocks movements on archived items and deletion of used ones", async () => {
    const { deps, a } = await setup();
    const { id } = await createItem(deps, a, input);
    await recordMovement(deps, a, id, move("IN", 1));
    await expect(deleteItem(deps, a, id)).rejects.toMatchObject({ code: "IN_USE" });
    await updateItem(deps, a, id, { isActive: false });
    await expect(recordMovement(deps, a, id, move("IN", 1))).rejects.toMatchObject({ code: "ITEM_ARCHIVED" });
  });
});

describe("tenant isolation", () => {
  it("keeps company A away from company B's items and vehicles", async () => {
    const { deps, store, a, b, foreignVehicle } = await setup();
    const theirs = await createItem(deps, b, input);
    const missing = { status: 404 };
    await expect(getItem(deps, a, theirs.id)).rejects.toMatchObject(missing);
    await expect(updateItem(deps, a, theirs.id, { name: "X" })).rejects.toMatchObject(missing);
    await expect(deleteItem(deps, a, theirs.id)).rejects.toMatchObject(missing);
    await expect(recordMovement(deps, a, theirs.id, move("IN", 1))).rejects.toMatchObject(missing);
    expect((await listItems(deps, a, ALL)).total).toBe(0);

    const mine = await createItem(deps, a, input);
    await expect(
      recordMovement(deps, a, mine.id, move("IN", 1, { vehicleId: foreignVehicle.id })),
    ).rejects.toMatchObject({ code: "VEHICLE_NOT_FOUND" });
    expect(store.moves).toHaveLength(0);
  });
});

describe("input rules", () => {
  it("parses money to minor units and refuses unsafe fields", () => {
    const parsed = createItemSchema.parse({ sku: "a", name: "A", currency: "USD", unitCost: "12,50" });
    expect(parsed).toMatchObject({ sku: "A", unitCostMinor: 1250n });
    expect(() => createItemSchema.parse({ ...parsed, companyId: "x" })).toThrow();
    expect(() => updateItemSchema.parse({ quantityOnHand: 100 })).toThrow();
    expect(() => updateItemSchema.parse({ unitCost: "5" })).toThrow();
    expect(() => move("OUT", -1)).toThrow();
    expect(() => move("IN", 1.5)).toThrow();
    expect(() => movementSchema.parse({ type: "ADJUSTMENT", quantity: 1 })).toThrow();
  });
});