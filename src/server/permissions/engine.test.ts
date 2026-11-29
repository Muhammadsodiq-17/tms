import type { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { buildDefaultPermissionRows } from "@/lib/defaults";
import { createMemoryKv } from "@/server/kv";
import type { PermissionCell, PermissionRepo } from "@/server/ports";
import { createPermissionEngine } from "./engine";

function cellsFor(companyId: string): PermissionCell[] {
  return buildDefaultPermissionRows(companyId).map(({ role, area, action, allowed }) => ({ role, area, action, allowed }));
}

function setup() {
  const clock = { value: 0 };
  const kv = createMemoryKv(() => clock.value);
  const data = new Map<string, PermissionCell[]>([
    ["company_a", cellsFor("company_a")],
    ["company_b", cellsFor("company_b")],
  ]);
  const calls = { list: 0 };
  const repo: PermissionRepo = {
    async listByCompany(companyId) {
      calls.list += 1;
      return (data.get(companyId) ?? []).map((cell) => ({ ...cell }));
    },
    async applyChanges() {
      throw new Error("not used in engine tests");
    },
  };
  const engine = createPermissionEngine({ kv, repo });
  const set = (companyId: string, role: Role, area: PermissionCell["area"], action: PermissionCell["action"], allowed: boolean): void => {
    const cell = data.get(companyId)?.find((c) => c.role === role && c.area === area && c.action === action);
    if (cell === undefined) throw new Error("cell missing");
    cell.allowed = allowed;
  };
  return { clock, kv, data, calls, engine, set };
}

describe("OWNER", () => {
  it("is always allowed, even when the stored rows say otherwise or are missing", async () => {
    const { data, engine } = setup();
    for (const cell of data.get("company_a") ?? []) {
      if (cell.role === "OWNER") cell.allowed = false;
    }
    expect(await engine.can("company_a", "OWNER", "SETTINGS", "DELETE")).toBe(true);
    expect(await engine.can("company_without_rows", "OWNER", "FINANCE", "EDIT")).toBe(true);
  });

  it("gets full grants and read-only synthetic rows", async () => {
    const { data, engine } = setup();
    for (const cell of data.get("company_a") ?? []) {
      if (cell.role === "OWNER") cell.allowed = false;
    }
    const grants = await engine.grantsFor("company_a", "OWNER");
    expect(grants.FINANCE).toEqual(["VIEW", "EDIT", "DELETE"]);
    const owner = (await engine.loadMatrix("company_a")).filter((row) => row.role === "OWNER");
    expect(owner.length).toBeGreaterThan(0);
    expect(owner.every((row) => row.allowed && row.readOnly)).toBe(true);
  });
});

describe("decisions", () => {
  it("follows the seeded matrix", async () => {
    const { engine } = setup();
    expect(await engine.can("company_a", "MANAGER", "ORDERS", "DELETE")).toBe(true);
    expect(await engine.can("company_a", "DISPATCHER", "ORDERS", "DELETE")).toBe(false);
    expect(await engine.can("company_a", "DRIVER", "FINANCE", "VIEW")).toBe(false);
    expect(await engine.can("company_a", "SUPERADMIN", "ORDERS", "VIEW")).toBe(false);
  });

  it("keeps companies separate", async () => {
    const { engine, set } = setup();
    set("company_a", "STAFF", "FINANCE", "VIEW", true);
    expect(await engine.can("company_a", "STAFF", "FINANCE", "VIEW")).toBe(true);
    expect(await engine.can("company_b", "STAFF", "FINANCE", "VIEW")).toBe(false);
  });

  it("returns role grants for the UI", async () => {
    const { engine } = setup();
    const grants = await engine.grantsFor("company_a", "DRIVER");
    expect(grants.ORDERS).toEqual(["VIEW"]);
    expect(grants.FINANCE).toBeUndefined();
  });

  it("returns a complete matrix even when rows are missing", async () => {
    const { data, engine } = setup();
    data.set("company_a", []);
    const rows = await engine.loadMatrix("company_a");
    expect(rows).toHaveLength(6 * 13 * 3);
    expect(rows.filter((row) => row.role !== "OWNER").every((row) => !row.allowed && !row.readOnly)).toBe(true);
  });
});

describe("cache and invalidation", () => {
  it("loads rows once and then serves from the cache", async () => {
    const { calls, engine } = setup();
    await engine.can("company_a", "MANAGER", "ORDERS", "VIEW");
    await engine.can("company_a", "MANAGER", "CLIENTS", "VIEW");
    await engine.grantsFor("company_a", "STAFF");
    expect(calls.list).toBe(1);
  });

  it("does not hit storage at all for OWNER", async () => {
    const { calls, engine } = setup();
    await engine.can("company_a", "OWNER", "ORDERS", "VIEW");
    expect(calls.list).toBe(0);
  });

  it("serves stale data until invalidated, then reflects the change at once", async () => {
    const { engine, set } = setup();
    expect(await engine.can("company_a", "MANAGER", "USERS", "EDIT")).toBe(false);
    set("company_a", "MANAGER", "USERS", "EDIT", true);
    expect(await engine.can("company_a", "MANAGER", "USERS", "EDIT")).toBe(false);
    await engine.invalidate("company_a");
    expect(await engine.can("company_a", "MANAGER", "USERS", "EDIT")).toBe(true);
  });

  it("invalidates only the changed company", async () => {
    const { calls, engine } = setup();
    await engine.can("company_a", "MANAGER", "ORDERS", "VIEW");
    await engine.can("company_b", "MANAGER", "ORDERS", "VIEW");
    await engine.invalidate("company_a");
    await engine.can("company_b", "MANAGER", "ORDERS", "VIEW");
    expect(calls.list).toBe(2);
    await engine.can("company_a", "MANAGER", "ORDERS", "VIEW");
    expect(calls.list).toBe(3);
  });

  it("expires the cache after its ttl", async () => {
    const { calls, clock, engine } = setup();
    await engine.can("company_a", "MANAGER", "ORDERS", "VIEW");
    clock.value = 300_000;
    await engine.can("company_a", "MANAGER", "ORDERS", "VIEW");
    expect(calls.list).toBe(2);
  });

  it("ignores a corrupt cache entry", async () => {
    const { engine, kv } = setup();
    await kv.set("perm:grants:company_a:0", "not json", 60);
    expect(await engine.can("company_a", "MANAGER", "ORDERS", "VIEW")).toBe(true);
  });

  it("a read that started before a change cannot poison the cache after it", async () => {
    const clock = { value: 0 };
    const kv = createMemoryKv(() => clock.value);
    const rows = cellsFor("company_a");
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const repo: PermissionRepo = {
      async listByCompany() {
        const snapshot = rows.map((cell) => ({ ...cell }));
        await gate;
        return snapshot;
      },
      async applyChanges() {
        throw new Error("not used");
      },
    };
    const engine = createPermissionEngine({ kv, repo });

    const inFlight = engine.can("company_a", "MANAGER", "USERS", "EDIT");
    await new Promise((resolve) => setTimeout(resolve, 0));

    const target = rows.find((c) => c.role === "MANAGER" && c.area === "USERS" && c.action === "EDIT");
    if (target === undefined) throw new Error("cell missing");
    target.allowed = true;
    await engine.invalidate("company_a");
    release();

    expect(await inFlight).toBe(false);
    expect(await engine.can("company_a", "MANAGER", "USERS", "EDIT")).toBe(true);
  });
});