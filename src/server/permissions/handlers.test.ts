import type { PermissionAction, PermissionArea, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { handleListUsers } from "@/server/company/handlers";
import { bodyOf, createTestWorld, jsonRequest, type TestWorld } from "../../../tests/helpers/memory";
import { TENANT_ROLES } from "./defaults";
import { handleGetPermissions, handleUpdatePermissions } from "./handlers";

function put(world: TestWorld, cookie: string | undefined, changes: unknown, extra: Record<string, unknown> = {}): Promise<Response> {
  return handleUpdatePermissions(jsonRequest("PUT", "/api/permissions", { body: { changes, ...extra }, cookie }), world.deps);
}

function get(world: TestWorld, cookie: string | undefined): Promise<Response> {
  return handleGetPermissions(jsonRequest("GET", "/api/permissions", { cookie }), world.deps);
}

function stored(world: TestWorld, companyId: string, role: Role, area: PermissionArea, action: PermissionAction): boolean | undefined {
  return world.permissionCells
    .get(companyId)
    ?.find((cell) => cell.role === role && cell.area === area && cell.action === action)?.allowed;
}

function twoCompanies(world: TestWorld) {
  const a = world.addCompany("A", "+998900000001");
  const b = world.addCompany("B", "+998900000002");
  return { a, b };
}

describe("GET /api/permissions", () => {
  it("returns the full matrix with read-only OWNER rows", async () => {
    const world = createTestWorld();
    const { a } = twoCompanies(world);
    const response = await get(world, await world.cookieFor(a.ownerId));
    expect(response.status).toBe(200);
    const body = (await bodyOf(response)) as { matrix: Array<{ role: string; allowed: boolean; readOnly: boolean }> };
    expect(body.matrix).toHaveLength(6 * 13 * 3);
    const owner = body.matrix.filter((row) => row.role === "OWNER");
    expect(owner.every((row) => row.allowed && row.readOnly)).toBe(true);
    expect(body.matrix.filter((row) => row.role !== "OWNER").every((row) => !row.readOnly)).toBe(true);
  });

  it("answers 401 to anonymous callers", async () => {
    const world = createTestWorld();
    expect((await get(world, undefined)).status).toBe(401);
  });

  it("answers 403 to every non-owner role, even with the whole matrix granted", async () => {
    const world = createTestWorld();
    const { a } = twoCompanies(world);
    for (const cell of world.permissionCells.get(a.companyId) ?? []) cell.allowed = true;
    let index = 10;
    for (const role of TENANT_ROLES.filter((candidate) => candidate !== "OWNER")) {
      index += 1;
      const user = world.addUser({ companyId: a.companyId, role, phone: `+9989000001${index}` });
      expect((await get(world, await world.cookieFor(user.id))).status, role).toBe(403);
    }
  });

  it("shows only the caller's company (company A cannot read company B)", async () => {
    const world = createTestWorld();
    const { a, b } = twoCompanies(world);
    for (const cell of world.permissionCells.get(a.companyId) ?? []) {
      if (cell.role === "STAFF" && cell.area === "FINANCE" && cell.action === "VIEW") cell.allowed = true;
    }
    const find = async (ownerId: string): Promise<boolean | undefined> => {
      const body = (await bodyOf(await get(world, await world.cookieFor(ownerId)))) as {
        matrix: Array<{ role: string; area: string; action: string; allowed: boolean }>;
      };
      return body.matrix.find((row) => row.role === "STAFF" && row.area === "FINANCE" && row.action === "VIEW")?.allowed;
    };
    expect(await find(a.ownerId)).toBe(true);
    expect(await find(b.ownerId)).toBe(false);
  });
});

describe("PUT /api/permissions", () => {
  it("applies a change, returns the new matrix and writes an audit entry", async () => {
    const world = createTestWorld();
    const { a } = twoCompanies(world);
    const cookie = await world.cookieFor(a.ownerId);
    const response = await put(world, cookie, [{ role: "STAFF", area: "FINANCE", action: "VIEW", allowed: true }]);
    expect(response.status).toBe(200);
    const body = (await bodyOf(response)) as { changed: number; matrix: Array<{ role: string; area: string; action: string; allowed: boolean }> };
    expect(body.changed).toBe(1);
    expect(body.matrix.find((row) => row.role === "STAFF" && row.area === "FINANCE" && row.action === "VIEW")?.allowed).toBe(true);
    expect(stored(world, a.companyId, "STAFF", "FINANCE", "VIEW")).toBe(true);

    expect(world.auditLog).toHaveLength(1);
    expect(world.auditLog[0]).toMatchObject({
      companyId: a.companyId,
      actorId: a.ownerId,
      actorRole: "OWNER",
      action: "permissions.update",
      entityType: "RolePermission",
      before: [{ role: "STAFF", area: "FINANCE", action: "VIEW", allowed: false }],
      after: [{ role: "STAFF", area: "FINANCE", action: "VIEW", allowed: true }],
    });
  });

  it("writes only real changes and nothing for a no-op request", async () => {
    const world = createTestWorld();
    const { a } = twoCompanies(world);
    const cookie = await world.cookieFor(a.ownerId);
    const noop = await put(world, cookie, [{ role: "STAFF", area: "FINANCE", action: "VIEW", allowed: false }]);
    expect((await bodyOf(noop)).changed).toBe(0);
    expect(world.auditLog).toHaveLength(0);

    const mixed = await put(world, cookie, [
      { role: "STAFF", area: "FINANCE", action: "VIEW", allowed: false },
      { role: "STAFF", area: "REPORTS", action: "VIEW", allowed: true },
    ]);
    expect((await bodyOf(mixed)).changed).toBe(1);
    expect(world.auditLog).toHaveLength(1);
  });

  it("takes effect immediately for a role whose matrix was already cached", async () => {
    const world = createTestWorld();
    const { a } = twoCompanies(world);
    const owner = await world.cookieFor(a.ownerId);
    const staff = world.addUser({ companyId: a.companyId, role: "STAFF", phone: "+998900000010" });
    const staffCookie = await world.cookieFor(staff.id);
    const list = (): Promise<Response> => handleListUsers(jsonRequest("GET", "/api/company/users", { cookie: staffCookie }), world.deps);

    expect((await list()).status).toBe(403);
    expect((await list()).status).toBe(403);

    await put(world, owner, [{ role: "STAFF", area: "USERS", action: "VIEW", allowed: true }]);
    expect((await list()).status).toBe(200);

    await put(world, owner, [{ role: "STAFF", area: "USERS", action: "VIEW", allowed: false }]);
    expect((await list()).status).toBe(403);
  });

  it("cannot restrict OWNER, and rejects the whole batch", async () => {
    const world = createTestWorld();
    const { a } = twoCompanies(world);
    const cookie = await world.cookieFor(a.ownerId);

    const single = await put(world, cookie, [{ role: "OWNER", area: "ORDERS", action: "VIEW", allowed: false }]);
    expect(single.status).toBe(400);
    expect((await bodyOf(single)).error).toEqual({ code: "OWNER_READ_ONLY" });

    const mixed = await put(world, cookie, [
      { role: "STAFF", area: "REPORTS", action: "VIEW", allowed: true },
      { role: "OWNER", area: "SETTINGS", action: "EDIT", allowed: false },
    ]);
    expect(mixed.status).toBe(400);
    expect(stored(world, a.companyId, "STAFF", "REPORTS", "VIEW")).toBe(false);
    expect(stored(world, a.companyId, "OWNER", "SETTINGS", "EDIT")).toBe(true);
    expect(world.auditLog).toHaveLength(0);
    expect(await world.deps.engine.can(a.companyId, "OWNER", "SETTINGS", "EDIT")).toBe(true);
  });

  it("rejects SUPERADMIN, duplicate cells, unknown values and extra keys", async () => {
    const world = createTestWorld();
    const { a, b } = twoCompanies(world);
    const cookie = await world.cookieFor(a.ownerId);
    const cell = { role: "STAFF", area: "REPORTS", action: "VIEW", allowed: true };

    expect((await bodyOf(await put(world, cookie, [{ ...cell, role: "SUPERADMIN" }]))).error).toEqual({ code: "INVALID_ROLE" });
    expect((await bodyOf(await put(world, cookie, [cell, { ...cell, allowed: false }]))).error).toEqual({ code: "DUPLICATE_CELL" });
    expect((await put(world, cookie, [])).status).toBe(400);
    expect((await put(world, cookie, [{ ...cell, area: "NOPE" }])).status).toBe(400);
    expect((await put(world, cookie, [{ ...cell, allowed: "yes" }])).status).toBe(400);
    expect((await put(world, cookie, [{ ...cell, companyId: b.companyId }])).status).toBe(400);
    expect((await put(world, cookie, [cell], { companyId: b.companyId })).status).toBe(400);
    expect(world.auditLog).toHaveLength(0);
  });

  it("is OWNER only: every other role gets 403 and nothing changes", async () => {
    const world = createTestWorld();
    const { a } = twoCompanies(world);
    for (const cell of world.permissionCells.get(a.companyId) ?? []) cell.allowed = true;
    const manager = world.addUser({ companyId: a.companyId, role: "MANAGER", phone: "+998900000010" });
    const response = await put(world, await world.cookieFor(manager.id), [
      { role: "STAFF", area: "FINANCE", action: "DELETE", allowed: false },
    ]);
    expect(response.status).toBe(403);
    expect(stored(world, a.companyId, "STAFF", "FINANCE", "DELETE")).toBe(true);
    expect((await put(world, undefined, [])).status).toBe(401);
  });

  it("rejects a foreign origin", async () => {
    const world = createTestWorld();
    const { a } = twoCompanies(world);
    const request = jsonRequest("PUT", "/api/permissions", {
      body: { changes: [{ role: "STAFF", area: "REPORTS", action: "VIEW", allowed: true }] },
      cookie: await world.cookieFor(a.ownerId),
      origin: "https://evil.example",
    });
    expect((await handleUpdatePermissions(request, world.deps)).status).toBe(403);
  });

  it("only ever changes the caller's company (company A cannot write company B)", async () => {
    const world = createTestWorld();
    const { a, b } = twoCompanies(world);
    const managerB = world.addUser({ companyId: b.companyId, role: "MANAGER", phone: "+998900000020" });
    const staffB = world.addUser({ companyId: b.companyId, role: "STAFF", phone: "+998900000021" });
    const listB = (userId: string): Promise<Response> =>
      world.cookieFor(userId).then((cookie) => handleListUsers(jsonRequest("GET", "/api/company/users", { cookie }), world.deps));
    expect((await listB(managerB.id)).status).toBe(200);
    expect((await listB(staffB.id)).status).toBe(403);

    const ownerA = await world.cookieFor(a.ownerId);
    await put(world, ownerA, [
      { role: "MANAGER", area: "USERS", action: "VIEW", allowed: false },
      { role: "STAFF", area: "USERS", action: "VIEW", allowed: true },
    ]);

    expect(stored(world, a.companyId, "MANAGER", "USERS", "VIEW")).toBe(false);
    expect(stored(world, b.companyId, "MANAGER", "USERS", "VIEW")).toBe(true);
    expect(stored(world, b.companyId, "STAFF", "USERS", "VIEW")).toBe(false);
    expect((await listB(managerB.id)).status).toBe(200);
    expect((await listB(staffB.id)).status).toBe(403);
    expect(world.auditLog.every((entry) => entry.companyId === a.companyId)).toBe(true);
  });
});