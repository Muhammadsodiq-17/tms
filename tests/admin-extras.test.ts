import { describe, expect, it } from "vitest";
import { isProtectedPath } from "@/lib/auth-paths";
import { getAddOns, listLeads, setAddOn, updateLead, type ExtrasDeps } from "@/server/admin/extras";
import { handleCreateCompany, handleInviteUser } from "@/server/company/handlers";
import { APP_URL, createTestWorld } from "./helpers/memory";

const post = (body: unknown, cookie = ""): Request =>
  new Request(`${APP_URL}/api/x`, {
    method: "POST",
    headers: { cookie, origin: APP_URL, "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("admin extras and SUPERADMIN creation", () => {
  it("refuses company A's owner on company B's admin routes", async () => {
    const world = createTestWorld();
    const a = world.addCompany("A", "+998901111111");
    const b = world.addCompany("B", "+998902222222");
    const cookie = await world.cookieFor(a.ownerId);
    const deps = { ...world.deps, admin: {}, extras: {} } as unknown as ExtrasDeps;
    const responses = await Promise.all([
      getAddOns(post({}, cookie), b.companyId, deps),
      setAddOn(post({ code: "GPS", active: true }, cookie), b.companyId, deps),
      listLeads(post({}, cookie), deps),
      updateLead(post({ status: "NEW" }, cookie), "lead", deps),
    ]);
    expect(responses.map((r) => r.status)).toEqual([403, 403, 403, 403]);
  });

  it("cannot create a SUPERADMIN through signup or invite", async () => {
    const world = createTestWorld();
    const a = world.addCompany("A", "+998901111111");
    const signup = await handleCreateCompany(post({ companyName: "Xx", fullName: "Yy", role: "SUPERADMIN" }), world.deps);
    const invite = await handleInviteUser(
      post({ role: "SUPERADMIN", fullName: "Zz", phone: "+998903333333" }, await world.cookieFor(a.ownerId)),
      world.deps,
    );
    expect([signup.status, invite.status]).toEqual([400, 400]);
    expect([...world.users.values()].some((user) => user.role === "SUPERADMIN")).toBe(false);
  });

  it("protects /admin", () => {
    expect(isProtectedPath("/admin")).toBe(true);
  });
});