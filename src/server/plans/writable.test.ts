import { describe, expect, it } from "vitest";
import { requirePermission, type GuardDeps } from "@/server/auth/guards";
import { handle, jsonResponse } from "@/server/http";
import { createEntitlementWorld, DAY_MS } from "../../../tests/helpers/entitlements";
import { createTestWorld, jsonRequest } from "../../../tests/helpers/memory";
import { requireWritable, type WritableDeps } from "./writable";

type Deps = GuardDeps & WritableDeps;

function setup() {
  const auth = createTestWorld();
  const ent = createEntitlementWorld();
  const a = auth.addCompany("A", "+998900000001");
  const b = auth.addCompany("B", "+998900000002");
  ent.setSubscription(a.companyId);
  ent.setSubscription(b.companyId);
  const deps: Deps = {
    sessions: auth.deps.sessions,
    users: auth.deps.users,
    engine: auth.deps.engine,
    now: ent.deps.now,
    entitlements: ent.deps.entitlements,
  };
  const withoutEntitlements: Deps = {
    sessions: auth.deps.sessions,
    users: auth.deps.users,
    engine: auth.deps.engine,
  };
  return { auth, ent, a, b, deps, withoutEntitlements };
}

const writeHandler = (request: Request, deps: Deps): Promise<Response> =>
  handle(async () => {
    const ctx = await requirePermission("VEHICLES", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    return jsonResponse({ ok: true, companyId: ctx.companyId });
  });

const readHandler = (request: Request, deps: Deps): Promise<Response> =>
  handle(async () => {
    const ctx = await requirePermission("VEHICLES", "VIEW")(request, deps);
    return jsonResponse({ ok: true, companyId: ctx.companyId });
  });

describe("requireWritable", () => {
  it("does nothing when the deps have no entitlements, even without a session", async () => {
    const { withoutEntitlements } = setup();
    const request = jsonRequest("POST", "/api/vehicles");
    await expect(requireWritable(request, withoutEntitlements)).resolves.toBeUndefined();
  });

  it("lets a company with a running trial write and reads only that company", async () => {
    const { auth, ent, a, deps } = setup();
    const cookie = await auth.cookieFor(a.ownerId);
    await expect(requireWritable(jsonRequest("POST", "/api/vehicles", { cookie }), deps)).resolves.toBeUndefined();
    expect(ent.reads).toEqual([a.companyId]);
  });

  it("blocks an expired company with 402 SUBSCRIPTION_EXPIRED", async () => {
    const { auth, ent, a, deps } = setup();
    ent.setSubscription(a.companyId, { status: "EXPIRED" });
    const cookie = await auth.cookieFor(a.ownerId);
    await expect(requireWritable(jsonRequest("POST", "/api/vehicles", { cookie }), deps)).rejects.toMatchObject({
      status: 402,
      code: "SUBSCRIPTION_EXPIRED",
    });
  });

  it("blocks a company without a subscription with 402 NO_SUBSCRIPTION", async () => {
    const { auth, ent, a, deps } = setup();
    ent.clearSubscription(a.companyId);
    const cookie = await auth.cookieFor(a.ownerId);
    await expect(requireWritable(jsonRequest("POST", "/api/vehicles", { cookie }), deps)).rejects.toMatchObject({
      status: 402,
      code: "NO_SUBSCRIPTION",
    });
  });

  it("answers 401 without a session and reads nothing", async () => {
    const { ent, deps } = setup();
    await expect(requireWritable(jsonRequest("POST", "/api/vehicles"), deps)).rejects.toMatchObject({
      status: 401,
      code: "UNAUTHENTICATED",
    });
    expect(ent.reads).toEqual([]);
  });

  it("takes the company from the session, never from the request", async () => {
    const { auth, ent, a, b, deps } = setup();
    ent.setSubscription(a.companyId, { status: "EXPIRED" });

    const cookieA = await auth.cookieFor(a.ownerId);
    const asA = jsonRequest("POST", `/api/vehicles?companyId=${b.companyId}`, {
      cookie: cookieA,
      body: { companyId: b.companyId },
    });
    await expect(requireWritable(asA, deps)).rejects.toMatchObject({ status: 402 });
    expect(ent.reads).toEqual([a.companyId]);

    const cookieB = await auth.cookieFor(b.ownerId);
    const asB = jsonRequest("POST", `/api/vehicles?companyId=${a.companyId}`, {
      cookie: cookieB,
      body: { companyId: a.companyId },
    });
    await expect(requireWritable(asB, deps)).resolves.toBeUndefined();
    expect(ent.reads).toEqual([a.companyId, b.companyId]);
  });

  it("uses the company of a verified ctx and skips the session", async () => {
    const { ent, deps } = setup();
    ent.setSubscription("company-x");
    const request = jsonRequest("POST", "/api/vehicles");
    await expect(requireWritable(request, deps, { companyId: "company-x" })).resolves.toBeUndefined();
    expect(ent.reads).toEqual(["company-x"]);

    ent.setSubscription("company-x", { status: "EXPIRED" });
    await expect(requireWritable(request, deps, { companyId: "company-x" })).rejects.toMatchObject({ status: 402 });
  });

  it("follows the clock of the deps", async () => {
    const { auth, ent, a, deps } = setup();
    const cookie = await auth.cookieFor(a.ownerId);
    ent.clock.value += 14 * DAY_MS - 1;
    await expect(requireWritable(jsonRequest("POST", "/api/vehicles", { cookie }), deps)).resolves.toBeUndefined();
    ent.clock.value += 1;
    await expect(requireWritable(jsonRequest("POST", "/api/vehicles", { cookie }), deps)).rejects.toMatchObject({
      status: 402,
    });
  });
});

describe("a write handler that calls requireWritable", () => {
  it("writes for a trial company, answers 402 for an expired one, and keeps reads open", async () => {
    const { auth, ent, a, deps } = setup();
    const cookie = await auth.cookieFor(a.ownerId);

    const ok = await writeHandler(jsonRequest("POST", "/api/vehicles", { cookie, body: {} }), deps);
    expect(ok.status).toBe(200);

    ent.setSubscription(a.companyId, { status: "EXPIRED" });
    const blocked = await writeHandler(jsonRequest("POST", "/api/vehicles", { cookie, body: {} }), deps);
    expect(blocked.status).toBe(402);
    expect(await blocked.json()).toEqual({
      error: { code: "SUBSCRIPTION_EXPIRED", upgrade: true, planCode: "TRIAL", readOnly: true },
    });

    const read = await readHandler(jsonRequest("GET", "/api/vehicles", { cookie }), deps);
    expect(read.status).toBe(200);
  });

  it("checks the permission first: a user without access gets 403, not 402", async () => {
    const { auth, ent, a, deps } = setup();
    ent.setSubscription(a.companyId, { status: "EXPIRED" });
    const driver = auth.addUser({ companyId: a.companyId, role: "DRIVER", phone: "+998900000010" });
    const cookie = await auth.cookieFor(driver.id);
    const response = await writeHandler(jsonRequest("POST", "/api/vehicles", { cookie, body: {} }), deps);
    expect(response.status).toBe(403);
  });

  it("does not block a handler whose deps have no entitlements", async () => {
    const { auth, ent, a, withoutEntitlements } = setup();
    ent.setSubscription(a.companyId, { status: "EXPIRED" });
    const cookie = await auth.cookieFor(a.ownerId);
    const response = await writeHandler(jsonRequest("POST", "/api/vehicles", { cookie, body: {} }), withoutEntitlements);
    expect(response.status).toBe(200);
  });
});