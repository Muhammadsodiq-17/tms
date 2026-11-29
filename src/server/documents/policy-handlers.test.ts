import type { DocumentMode, PermissionAction } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { isDefaultAllowed, TENANT_ROLES } from "@/server/permissions/defaults";
import { createComplianceWorld } from "../../../tests/helpers/compliance";
import { json } from "../../../tests/helpers/domain";

interface PolicyJson {
  policy: { mode: DocumentMode; warnDaysBeforeExpiry: number; requiredTypes: string[] };
  modes?: string[];
  requirableTypes?: string[];
}

async function twoCompanies() {
  const cw = createComplianceWorld();
  const a = await cw.makeCompany("A", "+998900000001");
  const b = await cw.makeCompany("B", "+998900000002");
  return { cw, a, b };
}

describe("GET and PUT /api/documents/policy", () => {
  it("returns the default policy with the available modes and types", async () => {
    const { cw, a } = await twoCompanies();
    const body = await json<PolicyJson>(await cw.call("GET", "/api/documents/policy", { cookie: a.cookie }));
    expect(body.policy).toEqual({ mode: "WARN_ONLY", warnDaysBeforeExpiry: 30, requiredTypes: ["DRIVER_LICENSE", "VEHICLE_REGISTRATION", "INSURANCE"] });
    expect(body.modes).toEqual(["WARN_ONLY", "BLOCK_EXPIRED", "STRICT"]);
    expect(body.requirableTypes).toEqual(["DRIVER_LICENSE", "VEHICLE_REGISTRATION", "INSURANCE"]);
  });

  it("changes the mode and audits it", async () => {
    const { cw, a } = await twoCompanies();
    const response = await cw.call("PUT", "/api/documents/policy", { cookie: a.cookie, body: { mode: "STRICT", warnDaysBeforeExpiry: 14, requiredTypes: ["INSURANCE"] } });
    expect(response.status).toBe(200);
    expect((await json<PolicyJson>(response)).policy).toEqual({ mode: "STRICT", warnDaysBeforeExpiry: 14, requiredTypes: ["INSURANCE"] });
    expect((await json<PolicyJson>(await cw.call("GET", "/api/documents/policy", { cookie: a.cookie }))).policy.mode).toBe("STRICT");
    expect(cw.dw.world.auditLog.at(-1)).toMatchObject({ companyId: a.companyId, actorId: a.ownerId, action: "documents.policy.update" });
  });

  it.each([
    [{}],
    [{ mode: "LOOSE" }],
    [{ warnDaysBeforeExpiry: 999 }],
    [{ requiredTypes: ["CMR"] }],
    [{ mode: "STRICT", companyId: "other" }],
  ])("rejects the invalid body %j", async (body) => {
    const { cw, a } = await twoCompanies();
    expect((await cw.call("PUT", "/api/documents/policy", { cookie: a.cookie, body })).status).toBe(400);
    expect(cw.dw.world.auditLog).toHaveLength(0);
  });

  it("rejects a foreign origin", async () => {
    const { cw, a } = await twoCompanies();
    const response = await cw.call("PUT", "/api/documents/policy", { cookie: a.cookie, body: { mode: "STRICT" }, origin: "https://evil.example" });
    expect(response.status).toBe(403);
  });
});

describe("permissions", () => {
  it.each(TENANT_ROLES)("%s gets exactly what the SETTINGS matrix allows", async (role) => {
    const cw = createComplianceWorld();
    const index = TENANT_ROLES.indexOf(role);
    const owner = await cw.makeCompany(`Company ${role}`, `+99890100000${index}`);
    const cookie = role === "OWNER" ? owner.cookie : (await cw.login(owner.companyId, role, `+99890200000${index}`)).cookie;
    const expected = (action: PermissionAction, ok: number): number => (isDefaultAllowed(role, "SETTINGS", action) ? ok : 403);
    expect((await cw.call("GET", "/api/documents/policy", { cookie })).status).toBe(expected("VIEW", 200));
    expect((await cw.call("PUT", "/api/documents/policy", { cookie, body: { mode: "BLOCK_EXPIRED" } })).status).toBe(expected("EDIT", 200));
  });

  it("answers 401 to anonymous callers", async () => {
    const { cw } = await twoCompanies();
    expect((await cw.call("GET", "/api/documents/policy")).status).toBe(401);
    expect((await cw.call("PUT", "/api/documents/policy", { body: { mode: "STRICT" } })).status).toBe(401);
  });
});

describe("tenant isolation", () => {
  it("company A cannot read or write company B's policy", async () => {
    const { cw, a, b } = await twoCompanies();
    await cw.call("PUT", "/api/documents/policy", { cookie: a.cookie, body: { mode: "STRICT" } });
    expect((await json<PolicyJson>(await cw.call("GET", "/api/documents/policy", { cookie: b.cookie }))).policy.mode).toBe("WARN_ONLY");
    await cw.call("PUT", "/api/documents/policy", { cookie: b.cookie, body: { mode: "BLOCK_EXPIRED" } });
    expect((await json<PolicyJson>(await cw.call("GET", "/api/documents/policy", { cookie: a.cookie }))).policy.mode).toBe("STRICT");
    expect(cw.dw.world.auditLog.map((entry) => entry.companyId)).toEqual([a.companyId, b.companyId]);
  });
});