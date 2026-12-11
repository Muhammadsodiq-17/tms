import { describe, expect, it, vi } from "vitest";
import * as fuelSettings from "@/app/api/fuel/settings/route";
import * as movements from "@/app/api/inventory/[id]/movements/route";
import * as item from "@/app/api/inventory/[id]/route";
import * as items from "@/app/api/inventory/route";
import * as optimize from "@/app/api/routing/optimize/route";
import * as fuelLog from "@/app/api/vehicles/[id]/fuel/[logId]/route";
import * as fuel from "@/app/api/vehicles/[id]/fuel/route";
import * as record from "@/app/api/vehicles/[id]/maintenance/[recordId]/route";
import * as records from "@/app/api/vehicles/[id]/maintenance/route";

const h = vi.hoisted(() => {
  const spy = () => vi.fn(async (..._args: unknown[]) => new Response("ok"));
  return {
    listFuel: spy(),
    createFuel: spy(),
    deleteFuel: spy(),
    settings: spy(),
    listRecords: spy(),
    createRecord: spy(),
    clearReminder: spy(),
    deleteRecord: spy(),
    listItems: spy(),
    createItem: spy(),
    getItem: spy(),
    updateItem: spy(),
    deleteItem: spy(),
    createMovement: spy(),
    optimize: spy(),
  };
});

vi.mock("@/server/fleet/deps", () => ({ getFleetDeps: () => "fleet" }));
vi.mock("@/server/routing/deps", () => ({ getRoutingDeps: () => "routing" }));
vi.mock("@/server/fuel/handlers", () => ({
  handleListFuel: h.listFuel,
  handleCreateFuel: h.createFuel,
  handleDeleteFuel: h.deleteFuel,
  handleUpdateFuelSettings: h.settings,
}));
vi.mock("@/server/maintenance/handlers", () => ({
  handleListMaintenance: h.listRecords,
  handleCreateMaintenance: h.createRecord,
  handleClearReminder: h.clearReminder,
  handleDeleteMaintenance: h.deleteRecord,
}));
vi.mock("@/server/inventory/handlers", () => ({
  handleListItems: h.listItems,
  handleCreateItem: h.createItem,
  handleGetItem: h.getItem,
  handleUpdateItem: h.updateItem,
  handleDeleteItem: h.deleteItem,
  handleCreateMovement: h.createMovement,
}));
vi.mock("@/server/routing/handlers", () => ({ handleOptimizeRoute: h.optimize }));

const request = new Request("http://localhost:3000/api/x?companyId=other");
const one = { params: Promise.resolve({ id: "v1" }) };
const log = { params: Promise.resolve({ id: "v1", logId: "l1" }) };
const rec = { params: Promise.resolve({ id: "v1", recordId: "r1" }) };

describe("fleet API routes", () => {
  it("all run on Node and are never cached", () => {
    for (const route of [fuel, fuelLog, fuelSettings, records, record, items, item, movements, optimize]) {
      expect(route.runtime).toBe("nodejs");
      expect(route.dynamic).toBe("force-dynamic");
    }
  });

  it.each([
    ["GET fuel", () => fuel.GET(request, one), h.listFuel, ["fleet", "v1"]],
    ["POST fuel", () => fuel.POST(request, one), h.createFuel, ["fleet", "v1"]],
    ["DELETE fuel log", () => fuelLog.DELETE(request, log), h.deleteFuel, ["fleet", "v1", "l1"]],
    ["PUT fuel settings", () => fuelSettings.PUT(request), h.settings, ["fleet"]],
    ["GET maintenance", () => records.GET(request, one), h.listRecords, ["fleet", "v1"]],
    ["POST maintenance", () => records.POST(request, one), h.createRecord, ["fleet", "v1"]],
    ["PATCH maintenance", () => record.PATCH(request, rec), h.clearReminder, ["fleet", "v1", "r1"]],
    ["DELETE maintenance", () => record.DELETE(request, rec), h.deleteRecord, ["fleet", "v1", "r1"]],
    ["GET items", () => items.GET(request), h.listItems, ["fleet"]],
    ["POST item", () => items.POST(request), h.createItem, ["fleet"]],
    ["GET item", () => item.GET(request, one), h.getItem, ["fleet", "v1"]],
    ["PATCH item", () => item.PATCH(request, one), h.updateItem, ["fleet", "v1"]],
    ["DELETE item", () => item.DELETE(request, one), h.deleteItem, ["fleet", "v1"]],
    ["POST movement", () => movements.POST(request, one), h.createMovement, ["fleet", "v1"]],
    ["POST optimize", () => optimize.POST(request), h.optimize, ["routing"]],
  ])("%s reaches its handler with only the URL ids", async (_name, run, handler, args) => {
    await run();
    expect(handler).toHaveBeenCalledWith(request, ...args);
  });
});