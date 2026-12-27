import { describe, expect, it } from "vitest";
import { createPlanRequestWorld } from "../../../tests/helpers/plan-requests";
import { bodyOf, jsonRequest } from "../../../tests/helpers/memory";
import {
  exceedsLimits,
  handleDecidePlanRequest,
  handleGetPlanRequest,
  handleSubmitPlanRequest,
} from "./requests";

function setup() {
  const world = createPlanRequestWorld();
  const a = world.w.addCompany("A", "+998900000001");
  return { ...world, a };
}
type World = ReturnType<typeof setup>;

async function submit(s: World, body: unknown, userId = s.a.ownerId) {
  const cookie = await s.w.auth.cookieFor(userId);
  const response = await handleSubmitPlanRequest(jsonRequest("POST", "/api/billing/plan-requests", { cookie, body }), s.deps);
  return { status: response.status, body: await bodyOf(response) };
}

async function decide(s: World, body: unknown, userId = s.superadminId, id = "req_1") {
  const cookie = await s.w.auth.cookieFor(userId);
  const request = jsonRequest("PATCH", `/api/admin/plan-requests/${id}`, { cookie, body });
  const response = await handleDecidePlanRequest(request, id, s.deps);
  return { status: response.status, body: await bodyOf(response) };
}

describe("submit", () => {
  it("stores a pending request and changes nothing yet", async () => {
    const s = setup();
    expect((await submit(s, { planCode: "STARTER", addOns: ["GPS"] })).status).toBe(201);
    expect(s.w.activations).toHaveLength(0);
    expect(s.w.checkouts).toHaveLength(0);
    expect(s.audits.map((entry) => entry.action)).toEqual(["PLAN_REQUEST_SUBMITTED"]);
  });

  it("allows one open request per company", async () => {
    const s = setup();
    await submit(s, { planCode: "STARTER" });
    const second = await submit(s, { planCode: "BUSINESS" });
    expect(second.status).toBe(409);
    expect(second.body).toMatchObject({ error: { code: "PLAN_REQUEST_PENDING" } });
  });

  it("works for an expired company", async () => {
    const s = setup();
    s.w.ent.setSubscription(s.a.companyId, { status: "EXPIRED" });
    expect((await submit(s, { planCode: "STARTER" })).status).toBe(201);
  });

  it("refuses an empty request and plans that cannot be bought", async () => {
    const s = setup();
    expect((await submit(s, {})).status).toBe(400);
    expect((await submit(s, { planCode: "ENTERPRISE" })).status).toBe(409);
    expect(s.rows).toHaveLength(0);
  });

  it("keeps companies apart", async () => {
    const s = setup();
    const b = s.w.addCompany("B", "+998900000002");
    await submit(s, { planCode: "STARTER" });
    const cookie = await s.w.auth.cookieFor(b.ownerId);
    const response = await handleGetPlanRequest(jsonRequest("GET", "/api/billing/plan-requests", { cookie }), s.deps);
    expect(await bodyOf(response)).toEqual({ request: null });
  });
});

describe("decide", () => {
  it("applies plan and add-ons on approval, once, and notifies", async () => {
    const s = setup();
    await submit(s, { planCode: "STARTER", addOns: ["GPS"] });
    expect((await decide(s, { action: "approve" })).status).toBe(200);
    expect(s.w.activations.map((entry) => entry.planCode)).toEqual(["STARTER"]);
    expect((await decide(s, { action: "approve" })).status).toBe(409);
    expect(s.w.activations).toHaveLength(1);
    expect(s.events).toMatchObject([{ type: "PLAN_REQUEST_DECIDED", payload: { approved: true } }]);
    expect(s.audits.at(-1)?.action).toBe("PLAN_REQUEST_APPROVED");
  });

  it("keeps the plan on rejection and allows a new request", async () => {
    const s = setup();
    await submit(s, { planCode: "STARTER" });
    expect((await decide(s, { action: "reject", reason: "No payment" })).status).toBe(200);
    expect(s.w.activations).toHaveLength(0);
    expect(s.rows[0]?.decisionReason).toBe("No payment");
    expect((await submit(s, { planCode: "STARTER" })).status).toBe(201);
  });

  it("blocks approval while usage exceeds the new limits", async () => {
    const s = setup();
    s.w.setUsage(s.a.companyId, { vehicles: 10_000, users: 1 });
    await submit(s, { planCode: "STARTER" });
    const result = await decide(s, { action: "approve" });
    expect(result.status).toBe(409);
    expect(result.body).toMatchObject({ error: { code: "PLAN_LIMIT_EXCEEDED", vehicles: 10_000 } });
    expect(s.rows[0]?.status).toBe("PENDING");
  });

  it("is closed to the company owner", async () => {
    const s = setup();
    await submit(s, { planCode: "STARTER" });
    expect((await decide(s, { action: "approve" }, s.a.ownerId)).status).toBe(403);
  });
});

describe("exceedsLimits", () => {
  it("treats a null user limit as unlimited and an exact fit as allowed", () => {
    expect(exceedsLimits({ maxVehicles: 5, maxUsers: null }, { vehicles: 5, users: 999 })).toBe(false);
    expect(exceedsLimits({ maxVehicles: 5, maxUsers: 3 }, { vehicles: 1, users: 4 })).toBe(true);
  });
});
