import { describe, expect, it } from "vitest";
import { createDomainWorld, DAY_MS, json } from "../../../tests/helpers/domain";
import { assertWithinLimit, checkCanCreate, getPlanUsage, limitReachedError, usageLabel } from "./limits";

async function setup() {
  const dw = createDomainWorld();
  const a = await dw.makeCompany("A", "+998900000001");
  const b = await dw.makeCompany("B", "+998900000002");
  const kind = dw.addKind(a.companyId, "TRUCK");
  return { dw, a, b, kind };
}

describe("usage", () => {
  it("formats 0/5 style labels", () => {
    expect(usageLabel(0, 5)).toBe("0/5");
    expect(usageLabel(3, null)).toBe("3");
  });

  it("counts active vehicles and pending or active users, not archived vehicles or blocked users", async () => {
    const { dw, a, kind } = await setup();
    dw.addVehicle(a.companyId, kind.id, "01A111AA");
    dw.addVehicle(a.companyId, kind.id, "01A222AA");
    dw.addVehicle(a.companyId, kind.id, "01A333AA", { isActive: false });
    dw.world.addUser({ companyId: a.companyId, role: "STAFF", phone: "+998900000010", status: "PENDING" });
    dw.world.addUser({ companyId: a.companyId, role: "STAFF", phone: "+998900000011", status: "BLOCKED" });
    const usage = await getPlanUsage(dw.deps.plans, a.companyId, dw.deps.now());
    expect(usage.vehicles).toEqual({ used: 2, max: 3 });
    expect(usage.users).toEqual({ used: 2, max: 3 });
    expect(usage.status).toBe("TRIAL");
  });

  it("treats a trial past its end date as expired", async () => {
    const { dw, a } = await setup();
    dw.setPlan(a.companyId, undefined, { trialEndsAt: new Date(dw.deps.now().getTime() - 1000) });
    const usage = await getPlanUsage(dw.deps.plans, a.companyId, dw.deps.now());
    expect(usage.status).toBe("EXPIRED");
    expect(() => assertWithinLimit(usage, "vehicles")).toThrow(expect.objectContaining({ status: 403, code: "SUBSCRIPTION_EXPIRED" }));
  });

  it("reports a missing subscription", async () => {
    const { dw, a } = await setup();
    dw.clearSubscription(a.companyId);
    await expect(getPlanUsage(dw.deps.plans, a.companyId, dw.deps.now())).rejects.toMatchObject({ status: 403, code: "NO_SUBSCRIPTION" });
  });
});

describe("limits", () => {
  it("blocks the vehicle after the plan limit with a clear upgrade error", async () => {
    const { dw, a, kind } = await setup();
    for (const plate of ["01A111AA", "01A222AA", "01A333AA"]) dw.addVehicle(a.companyId, kind.id, plate);
    await expect(checkCanCreate(dw.deps.plans, a.companyId, "vehicles", dw.deps.now())).rejects.toMatchObject({
      status: 403,
      code: "PLAN_LIMIT_REACHED",
      details: { resource: "vehicles", used: 3, max: 3, planCode: "TRIAL", upgrade: true },
    });
  });

  it("blocks users at the seat limit and allows unlimited plans", async () => {
    const { dw, a } = await setup();
    dw.world.addUser({ companyId: a.companyId, role: "STAFF", phone: "+998900000010" });
    dw.world.addUser({ companyId: a.companyId, role: "STAFF", phone: "+998900000011" });
    await expect(checkCanCreate(dw.deps.plans, a.companyId, "users", dw.deps.now())).rejects.toMatchObject({ code: "PLAN_LIMIT_REACHED" });
    dw.setPlan(a.companyId, { code: "ENTERPRISE", name: "Korxona", maxVehicles: 500, maxUsers: null }, { status: "ACTIVE", trialEndsAt: null });
    const usage = await checkCanCreate(dw.deps.plans, a.companyId, "users", dw.deps.now());
    expect(usage.users.max).toBeNull();
    expect(usage.status).toBe("ACTIVE");
  });

  it("builds the error with every detail the upgrade screen needs", () => {
    const error = limitReachedError("users", 3, 3, "TRIAL");
    expect(error.details).toEqual({ resource: "users", used: 3, max: 3, planCode: "TRIAL", upgrade: true });
  });
});

describe("GET /api/plans/usage", () => {
  it("returns the usage of the caller's company only", async () => {
    const { dw, a, b, kind } = await setup();
    dw.addVehicle(a.companyId, kind.id, "01A111AA");
    dw.setPlan(b.companyId, { code: "STARTER", name: "Boshlang'ich", maxVehicles: 10, maxUsers: 10 }, { status: "ACTIVE", trialEndsAt: null });
    const forA = await json<{ vehicles: { used: number; max: number }; canAddVehicle: boolean; plan: { code: string } }>(
      await dw.call("GET", "/api/plans/usage", { cookie: a.cookie }),
    );
    const forB = await json<{ vehicles: { used: number; max: number }; plan: { code: string } }>(
      await dw.call("GET", "/api/plans/usage", { cookie: b.cookie }),
    );
    expect(forA).toMatchObject({ vehicles: { used: 1, max: 3 }, canAddVehicle: true, plan: { code: "TRIAL" } });
    expect(forB).toMatchObject({ vehicles: { used: 0, max: 10 }, plan: { code: "STARTER" } });
  });

  it("turns canAddVehicle off when full or expired", async () => {
    const { dw, a, kind } = await setup();
    for (const plate of ["01A111AA", "01A222AA", "01A333AA"]) dw.addVehicle(a.companyId, kind.id, plate);
    const full = await json<{ canAddVehicle: boolean }>(await dw.call("GET", "/api/plans/usage", { cookie: a.cookie }));
    expect(full.canAddVehicle).toBe(false);
    dw.setPlan(a.companyId, undefined, { status: "EXPIRED" });
    const expired = await json<{ status: string; canAddVehicle: boolean }>(await dw.call("GET", "/api/plans/usage", { cookie: a.cookie }));
    expect(expired).toMatchObject({ status: "EXPIRED", canAddVehicle: false });
  });

  it("needs VEHICLES VIEW and a session", async () => {
    const { dw, a } = await setup();
    const driver = await dw.login(a.companyId, "DRIVER", "+998900000012");
    expect((await dw.call("GET", "/api/plans/usage", { cookie: driver.cookie })).status).toBe(403);
    expect((await dw.call("GET", "/api/plans/usage")).status).toBe(401);
    dw.clearSubscription(a.companyId);
    expect((await dw.call("GET", "/api/plans/usage", { cookie: a.cookie })).status).toBe(403);
  });

  it("uses the clock of the deps (trial end is exclusive)", async () => {
    const { dw, a } = await setup();
    dw.world.clock.value += 14 * DAY_MS;
    // Soat surilgach eski sessiya muddati tugagan bo'lishi mumkin, shuning uchun yangi sessiya ochamiz.
    const owner = await dw.login(a.companyId, "OWNER", "+998900000020");
    const res = await dw.call("GET", "/api/plans/usage", { cookie: owner.cookie });
    const body = await json<{ status: string }>(res);
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.status).toBe("EXPIRED");
  });
});