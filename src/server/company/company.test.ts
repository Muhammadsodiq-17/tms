import { describe, expect, it } from "vitest";
import { handleInviteUser, handleListUsers } from "@/server/company/handlers";
import type { KeyValueStore } from "@/server/kv";
import { createPermissionEngine } from "@/server/permissions/engine";
import { handleGetPermissions, handleUpdatePermissions } from "@/server/permissions/handlers";
import type { AppDeps, PermissionCell, PermissionRepo } from "@/server/ports";

const APP_URL = "http://localhost:3000";
const user = (id: string, companyId: string, role: string) => ({
  id, companyId, role, status: "ACTIVE", fullName: id, phone: null, email: null, locale: "uz", inviteExpiresAt: null,
});
const USERS = [user("owner-a", "company-a", "OWNER"), user("manager-a", "company-a", "MANAGER"), user("owner-b", "company-b", "OWNER")];
const token = (id: string): string => id.padEnd(43, "x");

function world(rows: PermissionCell[] = []) {
  const writes: Array<{ companyId: string; changes: readonly PermissionCell[] }> = [];
  const kv = { get: async () => null, set: async () => undefined, incr: async () => 1 } as unknown as KeyValueStore;
  const permissions = {
    listByCompany: async () => rows,
    applyChanges: async (companyId: string, changes: readonly PermissionCell[]) => {
      writes.push({ companyId, changes });
    },
  } as unknown as PermissionRepo;
  const deps = {
    appUrl: APP_URL,
    kv,
    permissions,
    engine: createPermissionEngine({ kv, repo: permissions }),
    sessions: { read: async (value: string) => ({ userId: value.replace(/x+$/, "") }), destroy: async () => undefined },
    users: {
      findById: async (id: string) => USERS.find((entry) => entry.id === id) ?? null,
      listByCompany: async (companyId: string) => USERS.filter((entry) => entry.companyId === companyId),
    },
  } as unknown as AppDeps;
  return { deps, writes };
}

function request(as: string, path: string, method = "GET", body?: unknown): Request {
  return new Request(`${APP_URL}${path}`, {
    method,
    headers: { cookie: `tms_session=${token(as)}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const change = { role: "DISPATCHER", area: "ORDERS", action: "VIEW", allowed: true };

describe("company team and permissions", () => {
  it("lists only the session company's users, whatever the query says", async () => {
    const { deps } = world();
    const response = await handleListUsers(request("owner-a", "/api/company/users?companyId=company-b"), deps);
    const body = (await response.json()) as { users: Array<{ id: string }> };
    expect(body.users.map((entry) => entry.id)).toEqual(["owner-a", "manager-a"]);
  });

  it("needs USERS view to list the team", async () => {
    const denied = await handleListUsers(request("manager-a", "/api/company/users"), world().deps);
    expect(denied.status).toBe(403);
    const granted = world([{ role: "MANAGER", area: "USERS", action: "VIEW", allowed: true }]);
    expect((await handleListUsers(request("manager-a", "/api/company/users"), granted.deps)).status).toBe(200);
  });

  it("keeps the matrix and invites owner-only", async () => {
    const { deps, writes } = world();
    const invite = { role: "STAFF", fullName: "Test User", phone: "+998901112233" };
    expect((await handleGetPermissions(request("manager-a", "/api/permissions"), deps)).status).toBe(403);
    expect((await handleUpdatePermissions(request("manager-a", "/api/permissions", "PUT", { changes: [change] }), deps)).status).toBe(403);
    expect((await handleInviteUser(request("manager-a", "/api/company/users", "POST", invite), deps)).status).toBe(403);
    expect(writes).toEqual([]);
  });

  it("writes to the session company and rejects a company in the body", async () => {
    const { deps, writes } = world();
    const forged = { companyId: "company-b", changes: [change] };
    expect((await handleUpdatePermissions(request("owner-a", "/api/permissions", "PUT", forged), deps)).status).toBe(400);
    expect((await handleUpdatePermissions(request("owner-a", "/api/permissions", "PUT", { changes: [change] }), deps)).status).toBe(200);
    expect(writes.map((entry) => entry.companyId)).toEqual(["company-a"]);
  });
});