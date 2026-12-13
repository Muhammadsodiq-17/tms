import type { PermissionArea, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { MENU_ITEMS, resolveMenu, type MenuItemId } from "@/lib/nav/menu";
import type { KeyValueStore } from "@/server/kv";
import { canSee } from "@/server/nav/shell";
import { buildDefaultPermissionRows, isDefaultAllowed, TENANT_ROLES } from "@/server/permissions/defaults";
import { createPermissionEngine } from "@/server/permissions/engine";
import type { PermissionRepo } from "@/server/ports";

/** Written out again on purpose: a wrong entry in MENU_RULES must fail here. */
const AREAS: Record<Exclude<MenuItemId, "driver" | "company">, PermissionArea> = {
  dashboard: "REPORTS",
  orders: "ORDERS",
  clients: "CLIENTS",
  cargoBoard: "CARGO_BOARD",
  schedule: "SCHEDULE",
  drivers: "DRIVERS",
  vehicles: "VEHICLES",
  map: "VEHICLES",
  inventory: "INVENTORY",
  documents: "DOCUMENTS",
  invoices: "FINANCE",
  payments: "FINANCE",
  expenses: "FINANCE",
  payroll: "FINANCE",
  calculator: "FINANCE",
  reports: "REPORTS",
  routing: "ROUTING",
  billing: "SETTINGS",
};

function engineWith(rows: ReturnType<typeof buildDefaultPermissionRows>) {
  const kv = { get: async () => null, set: async () => undefined, incr: async () => 1 };
  const repo = { listByCompany: async () => rows };
  return createPermissionEngine({
    kv: kv as unknown as KeyValueStore,
    repo: repo as unknown as PermissionRepo,
  });
}

async function menuFor(role: Role, rows = buildDefaultPermissionRows("c1")): Promise<string[]> {
  const grants = await engineWith(rows).grantsFor("c1", role);
  const groups = await resolveMenu({ can: async (id) => canSee(id, role, grants), has: async () => true });
  return groups.flatMap((group) => group.items.map((item) => item.id));
}

function expectedFor(role: Role): string[] {
  return MENU_ITEMS.filter((item) => {
    if (!item.available) return false;
    if (item.id === "driver") return role === "DRIVER";
    if (item.id === "company") return true;
    return isDefaultAllowed(role, AREAS[item.id], "VIEW");
  }).map((item) => item.id);
}

describe("menu visibility per role", () => {
  it.each([...TENANT_ROLES])("matches the default matrix for %s", async (role) => {
    expect(await menuFor(role)).toEqual(expectedFor(role));
  });

  it("gives the owner every built page except the driver's own", async () => {
    const all = MENU_ITEMS.filter((item) => item.available && item.id !== "driver").map((item) => item.id);
    expect(await menuFor("OWNER", [])).toEqual(all);
  });

  it("shows only matrix-free pages when the matrix is empty", async () => {
    const free = (ids: string[]): string[] => MENU_ITEMS.filter((item) => item.available && ids.includes(item.id)).map((item) => item.id);
    expect(await menuFor("DISPATCHER", [])).toEqual(free(["company"]));
    expect(await menuFor("DRIVER", [])).toEqual(free(["company", "driver"]));
  });
});