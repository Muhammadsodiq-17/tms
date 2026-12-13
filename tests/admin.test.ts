import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { listCompanies, updateCompany } from "@/server/admin/handlers";
import type { AdminDeps } from "@/server/admin/ports";
import type { AuditRecord } from "@/server/audit/port";
import { handleVerifyOtp } from "@/server/auth/handlers";
import { createPrismaRepos } from "@/server/prisma-repos";
import { APP_URL, createTestWorld } from "./helpers/memory";

function setup() {
  const world = createTestWorld();
  const owner = world.addCompany("A", "+998901111111");
  const admin = world.addUser({ companyId: null, role: "SUPERADMIN", phone: "+998900000001", status: "ACTIVE" });
  const written: AuditRecord[] = [];
  const company = {
    id: owner.companyId, name: "A", isActive: true, createdAt: new Date(0), planCode: null,
    subscriptionStatus: null, currentPeriodEnd: null, userCount: 1, vehicleCount: 0,
  };
  const deps: AdminDeps = {
    sessions: world.deps.sessions,
    users: world.deps.users,
    appUrl: APP_URL,
    admin: {
      list: async () => ({ items: [company], total: 1 }),
      find: async (id) => (id === company.id ? company : null),
      setActive: async (_id, active, audit) => {
        company.isActive = active;
        written.push(audit);
        return true;
      },
      changePlan: async () => "OK",
    },
  };
  return { world, owner, admin, deps, written, company };
}

const request = (cookie: string, body?: unknown, origin = APP_URL): Request =>
  new Request(`${APP_URL}/api/admin/companies`, {
    method: body === undefined ? "GET" : "PATCH",
    headers: { cookie, origin, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

describe("admin companies", () => {
  it("allows only a superadmin", async () => {
    const { world, owner, admin, deps } = setup();
    expect((await listCompanies(request(""), deps)).status).toBe(401);
    expect((await listCompanies(request(await world.cookieFor(owner.ownerId)), deps)).status).toBe(403);
    expect((await listCompanies(request(await world.cookieFor(admin.id)), deps)).status).toBe(200);
  });

  it("blocks with a reason, same origin only, and audits it", async () => {
    const { world, admin, deps, written, company } = setup();
    const cookie = await world.cookieFor(admin.id);
    const block = { action: "block", reason: "unpaid" };
    const bad = await updateCompany(request(cookie, block, "https://evil.example"), company.id, deps);
    expect(bad.status).toBe(403);
    expect((await updateCompany(request(cookie, { action: "block" }), company.id, deps)).status).toBe(400);
    expect(written).toHaveLength(0);
    expect((await updateCompany(request(cookie, block), company.id, deps)).status).toBe(200);
    expect(written[0]?.action).toBe("ADMIN_COMPANY_BLOCKED");
  });
});

describe("cross-cutting account rules", () => {
  it("loads users of an inactive company as BLOCKED", async () => {
    const row = {
      id: "u", companyId: "c", role: "OWNER", status: "ACTIVE", fullName: "X", phone: null,
      email: null, locale: "UZ", inviteExpiresAt: null, company: { isActive: false },
    };
    const prisma = { user: { findUnique: async () => row } } as unknown as PrismaClient;
    expect((await createPrismaRepos(prisma).users.findById("u"))?.status).toBe("BLOCKED");
  });

  it("rejects a role sent to sign-in", async () => {
    const { world } = setup();
    const body = { phone: "+998907777777", code: "123456", role: "SUPERADMIN" };
    const response = await handleVerifyOtp(
      new Request(`${APP_URL}/api/auth/verify-otp`, {
        method: "POST",
        headers: { origin: APP_URL, "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      world.deps,
    );
    expect(response.status).toBe(400);
  });
});