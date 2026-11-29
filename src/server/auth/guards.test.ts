import { describe, expect, it } from "vitest";
import { createTestWorld, jsonRequest } from "../../../tests/helpers/memory";
import { isDefaultAllowed, TENANT_ROLES } from "@/server/permissions/defaults";
import { requireCompany, requireOwner, requirePermission, requireUser } from "./guards";

async function statusOf(action: () => Promise<unknown>): Promise<number> {
  try {
    await action();
  } catch (error) {
    return typeof error === "object" && error !== null && "status" in error ? Number((error as { status: unknown }).status) : -1;
  }
  return 200;
}

describe("requireUser", () => {
  it("rejects requests without a cookie, with a junk cookie and with an unknown session", async () => {
    const world = createTestWorld();
    expect(await statusOf(() => requireUser(jsonRequest("GET", "/x"), world.deps))).toBe(401);
    expect(await statusOf(() => requireUser(jsonRequest("GET", "/x", { cookie: "tms_session=junk" }), world.deps))).toBe(401);
    const unknown = `tms_session=${"a".repeat(43)}`;
    expect(await statusOf(() => requireUser(jsonRequest("GET", "/x", { cookie: unknown }), world.deps))).toBe(401);
  });

  it("returns the user behind a valid session", async () => {
    const world = createTestWorld();
    const { ownerId } = world.addCompany("A", "+998900000001");
    const cookie = await world.cookieFor(ownerId);
    const user = await requireUser(jsonRequest("GET", "/x", { cookie }), world.deps);
    expect(user.id).toBe(ownerId);
  });

  it("blocks a blocked user immediately and destroys the session", async () => {
    const world = createTestWorld();
    const { companyId } = world.addCompany("A", "+998900000001");
    const staff = world.addUser({ companyId, role: "STAFF", phone: "+998900000002" });
    const cookie = await world.cookieFor(staff.id);
    const stored = world.users.get(staff.id);
    if (stored === undefined) throw new Error("missing");
    stored.status = "BLOCKED";
    expect(await statusOf(() => requireUser(jsonRequest("GET", "/x", { cookie }), world.deps))).toBe(403);
    stored.status = "ACTIVE";
    expect(await statusOf(() => requireUser(jsonRequest("GET", "/x", { cookie }), world.deps))).toBe(401);
  });

  it("does not accept a pending user", async () => {
    const world = createTestWorld();
    const { companyId } = world.addCompany("A", "+998900000001");
    const pending = world.addUser({ companyId, role: "STAFF", phone: "+998900000002", status: "PENDING" });
    const cookie = await world.cookieFor(pending.id);
    expect(await statusOf(() => requireUser(jsonRequest("GET", "/x", { cookie }), world.deps))).toBe(401);
  });
});

describe("requireCompany", () => {
  it("returns the company of the session user", async () => {
    const world = createTestWorld();
    world.addCompany("B", "+998900000009");
    const a = world.addCompany("A", "+998900000001");
    const cookie = await world.cookieFor(a.ownerId);
    const context = await requireCompany(jsonRequest("GET", "/x?companyId=other", { cookie }), world.deps);
    expect(context.companyId).toBe(a.companyId);
  });

  it("rejects users without a company", async () => {
    const world = createTestWorld();
    const admin = world.addUser({ companyId: null, role: "SUPERADMIN", phone: "+998900000099" });
    const cookie = await world.cookieFor(admin.id);
    expect(await statusOf(() => requireCompany(jsonRequest("GET", "/x", { cookie }), world.deps))).toBe(403);
  });
});

describe("requirePermission", () => {
  it("allows exactly what the matrix allows, per role", async () => {
    const world = createTestWorld();
    const { companyId } = world.addCompany("A", "+998900000001");
    let index = 10;
    for (const role of TENANT_ROLES) {
      index += 1;
      const user = world.addUser({ companyId, role, phone: `+9989000000${index}` });
      const cookie = await world.cookieFor(user.id);
      for (const action of ["VIEW", "EDIT", "DELETE"] as const) {
        const status = await statusOf(() => requirePermission("FINANCE", action)(jsonRequest("GET", "/x", { cookie }), world.deps));
        expect(status, `${role} FINANCE ${action}`).toBe(isDefaultAllowed(role, "FINANCE", action) ? 200 : 403);
      }
    }
  });

  it("returns the session company id", async () => {
    const world = createTestWorld();
    const { companyId, ownerId } = world.addCompany("A", "+998900000001");
    const cookie = await world.cookieFor(ownerId);
    const context = await requirePermission("ORDERS", "VIEW")(jsonRequest("GET", "/x", { cookie }), world.deps);
    expect(context).toEqual({ userId: ownerId, role: "OWNER", companyId });
  });
});

describe("requireOwner", () => {
  it("rejects every non-owner role, even with full matrix rights", async () => {
    const world = createTestWorld();
    const { companyId, ownerId } = world.addCompany("A", "+998900000001");
    for (const cell of world.permissionCells.get(companyId) ?? []) cell.allowed = true;
    const manager = world.addUser({ companyId, role: "MANAGER", phone: "+998900000002" });
    expect(
      await statusOf(async () =>
        requireOwner(jsonRequest("GET", "/x", { cookie: await world.cookieFor(manager.id) }), world.deps),
      ),
    ).toBe(403);
    const context = await requireOwner(jsonRequest("GET", "/x", { cookie: await world.cookieFor(ownerId) }), world.deps);
    expect(context.role).toBe("OWNER");
  });
});