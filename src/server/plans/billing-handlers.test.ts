import { describe, expect, it } from "vitest";
import { ADD_ONS, PLANS } from "@/lib/catalog";
import { createBillingWorld, type BillingWorld, type BillingWorldOptions } from "../../../tests/helpers/billing";
import { DAY_MS, makePlan } from "../../../tests/helpers/entitlements";
import { bodyOf, jsonRequest } from "../../../tests/helpers/memory";
import {
  handleActivatePlan,
  handleAddOnAction,
  handleBillingRequest,
  handleGetSubscription,
  handleListAddOns,
} from "./billing-handlers";
import type { BillingDeps } from "./billing-ports";

type Handler = (request: Request, deps: BillingDeps) => Promise<Response>;

interface AddOnJson {
  code: string;
  state: string;
  monthlyPriceMinor: string;
  activeUntil: string | null;
}

interface PlanJson {
  code: string;
  monthlyPriceMinor: string;
  selfServe: boolean;
  current: boolean;
  features: Record<string, boolean>;
}

const CONTACT = { contactName: "Aziz", contactPhone: "+998 90 000 00 01", note: " Call after 10:00 " };

function setup(options: BillingWorldOptions = {}) {
  const w = createBillingWorld(options);
  const a = w.addCompany("A", "+998900000001");
  const b = w.addCompany("B", "+998900000002");
  return { w, a, b };
}

async function send(w: BillingWorld, handler: Handler, method: string, path: string, userId: string, body?: unknown) {
  const cookie = await w.auth.cookieFor(userId);
  const response = await handler(jsonRequest(method, path, { cookie, body }), w.deps);
  return { status: response.status, body: await bodyOf(response) };
}

const getSubscription = (w: BillingWorld, userId: string, query = "") =>
  send(w, handleGetSubscription, "GET", `/api/billing/subscription${query}`, userId);
const buyPlan = (w: BillingWorld, userId: string, planCode: string) =>
  send(w, handleActivatePlan, "POST", "/api/billing/subscription", userId, { planCode });
const getAddOns = (w: BillingWorld, userId: string) => send(w, handleListAddOns, "GET", "/api/billing/addons", userId);
const addOnAction = (w: BillingWorld, userId: string, code: string, action: string) =>
  send(w, handleAddOnAction, "POST", "/api/billing/addons", userId, { code, action });
const sendRequest = (w: BillingWorld, userId: string, body: unknown) =>
  send(w, handleBillingRequest, "POST", "/api/billing/request", userId, body);

const addOnOf = (body: Record<string, unknown>, code: string): AddOnJson | undefined =>
  (body.addOns as AddOnJson[]).find((entry) => entry.code === code);

describe("access", () => {
  const routes: Array<[string, Handler, string, string, unknown]> = [
    ["GET subscription", handleGetSubscription, "GET", "/api/billing/subscription", undefined],
    ["POST subscription", handleActivatePlan, "POST", "/api/billing/subscription", { planCode: "STARTER" }],
    ["GET addons", handleListAddOns, "GET", "/api/billing/addons", undefined],
    ["POST addons", handleAddOnAction, "POST", "/api/billing/addons", { code: "GPS", action: "activate" }],
    ["POST request", handleBillingRequest, "POST", "/api/billing/request", { kind: "ENTERPRISE", ...CONTACT }],
  ];

  it.each(routes)("%s answers 401 without a session", async (_name, handler, method, path, body) => {
    const { w } = setup();
    const response = await handler(jsonRequest(method, path, { body }), w.deps);
    expect(response.status).toBe(401);
  });

  it.each(routes)("%s answers 403 for a user without the SETTINGS permission", async (_name, handler, method, path, body) => {
    const { w, a } = setup();
    const driver = w.auth.addUser({ companyId: a.companyId, role: "DRIVER", phone: "+998900000020" });
    const result = await send(w, handler, method, path, driver.id, body);
    expect(result.status).toBe(403);
    expect(w.checkouts).toHaveLength(0);
    expect(w.leads).toHaveLength(0);
  });

  it.each(routes.filter(([, , method]) => method === "POST"))(
    "%s refuses a foreign origin",
    async (_name, handler, method, path, body) => {
      const { w, a } = setup();
      const cookie = await w.auth.cookieFor(a.ownerId);
      const response = await handler(jsonRequest(method, path, { cookie, body, origin: "https://evil.example" }), w.deps);
      expect(response.status).toBe(403);
      expect(await bodyOf(response)).toEqual({ error: { code: "BAD_ORIGIN" } });
    },
  );
});

describe("GET /api/billing/subscription", () => {
  it("shows the trial, the usage, the features and the plans with prices from the catalogue", async () => {
    const { w, a } = setup();
    const { status, body } = await getSubscription(w, a.ownerId);
    const end = new Date(w.ent.clock.value + 14 * DAY_MS).toISOString();
    expect(status).toBe(200);
    expect(body).toMatchObject({
      subscription: {
        planCode: "TRIAL",
        status: "TRIAL",
        readOnly: false,
        trialEndsAt: end,
        currentPeriodEnd: end,
        daysLeft: 14,
        banner: { kind: "trial", daysLeft: 14 },
      },
      usage: { vehicles: { used: 0, max: 3 }, users: { used: 1, max: 3 } },
      features: [],
      stubActivation: true,
    });

    const plans = body.plans as PlanJson[];
    expect(plans.map((plan) => plan.code)).toEqual(PLANS.map((plan) => plan.code));
    expect(plans.find((plan) => plan.code === "STARTER")?.monthlyPriceMinor).toBe(
      PLANS.find((plan) => plan.code === "STARTER")?.monthlyPriceMinor.toString(),
    );
    expect(Object.fromEntries(plans.map((plan) => [plan.code, plan.selfServe]))).toEqual({
      TRIAL: false,
      STARTER: true,
      BUSINESS: true,
      ENTERPRISE: false,
    });
    expect(plans.filter((plan) => plan.current).map((plan) => plan.code)).toEqual(["TRIAL"]);
    expect(plans.find((plan) => plan.code === "TRIAL")?.features.telegram).toBe(true);
  });

  it("stays readable for an expired company and shows the expired banner", async () => {
    const { w, a } = setup();
    w.ent.setSubscription(a.companyId, { status: "EXPIRED", expiredAt: new Date("2026-12-01T00:00:00.000Z") });
    const { status, body } = await getSubscription(w, a.ownerId);
    expect(status).toBe(200);
    expect(body).toMatchObject({
      subscription: {
        status: "EXPIRED",
        readOnly: true,
        daysLeft: null,
        banner: { kind: "expired", endedAt: "2026-12-01T00:00:00.000Z" },
      },
      usage: { vehicles: { used: 0, max: 3 } },
    });
  });

  it("answers with no subscription and no usage for a company that has none, and still lists the plans", async () => {
    const { w, a } = setup();
    w.ent.clearSubscription(a.companyId);
    const { status, body } = await getSubscription(w, a.ownerId);
    expect(status).toBe(200);
    expect(body).toMatchObject({ subscription: null, usage: null, features: [] });
    const plans = body.plans as PlanJson[];
    expect(plans).toHaveLength(PLANS.length);
    expect(plans.some((plan) => plan.current)).toBe(false);
  });

  it("never mixes up companies, even when the request names another company", async () => {
    const { w, a, b } = setup();
    w.ent.setSubscription(b.companyId, {
      status: "ACTIVE",
      trialEndsAt: null,
      currentPeriodEnd: new Date(w.ent.clock.value + 30 * DAY_MS),
      plan: makePlan("BUSINESS", { includesGps: true }),
    });

    const asA = await getSubscription(w, a.ownerId, `?companyId=${b.companyId}`);
    expect(asA.body).toMatchObject({ subscription: { planCode: "TRIAL", status: "TRIAL" }, features: [] });

    const asB = await getSubscription(w, b.ownerId, `?companyId=${a.companyId}`);
    expect(asB.body).toMatchObject({ subscription: { planCode: "BUSINESS", status: "ACTIVE" }, features: ["gps"] });
  });
});

describe("POST /api/billing/subscription", () => {
  it("never activates a plan directly, even with the stub on", async () => {
    const { w, a } = setup();
    const result = await buyPlan(w, a.ownerId, "STARTER");
    expect(result.status).toBe(409);
    expect(result.body).toEqual({ error: { code: "PLAN_CHANGE_REQUIRES_APPROVAL" } });
    expect(w.checkouts).toHaveLength(0);
    expect(w.activations).toHaveLength(0);
  });
});

describe("add-ons", () => {
  it("lists the catalogue with prices as strings and the stub flag", async () => {
    const { w, a } = setup();
    const { status, body } = await getAddOns(w, a.ownerId);
    expect(status).toBe(200);
    expect(body.stubActivation).toBe(true);
    const gps = ADD_ONS.find((entry) => entry.code === "GPS");
    expect(addOnOf(body, "GPS")).toEqual({
      code: "GPS",
      name: gps?.name,
      monthlyPriceMinor: gps?.monthlyPriceMinor.toString(),
      currency: gps?.currency,
      state: "AVAILABLE",
      activeUntil: null,
    });
  });

  it("never activates an add-on directly", async () => {
    const { w, a } = setup();
    const result = await addOnAction(w, a.ownerId, "GPS", "activate");
    expect(result.status).toBe(409);
    expect(result.body).toEqual({ error: { code: "PLAN_CHANGE_REQUIRES_APPROVAL" } });
    expect(addOnOf((await getAddOns(w, a.ownerId)).body, "GPS")?.state).toBe("AVAILABLE");
  });

  it("still lets a company turn its own add-on off", async () => {
    const { w, a } = setup();
    w.ent.grantAddOn(a.companyId, "GPS", null);
    const off = await addOnAction(w, a.ownerId, "GPS", "deactivate");
    expect(off.status).toBe(200);
    expect(addOnOf(off.body, "GPS")?.state).toBe("AVAILABLE");
  });

  it("rejects an unknown add-on code or action", async () => {
    const { w, a } = setup();
    expect((await addOnAction(w, a.ownerId, "NOPE", "activate")).status).toBe(400);
    expect((await addOnAction(w, a.ownerId, "GPS", "explode")).status).toBe(400);
  });

  it("keeps company A's add-ons away from company B", async () => {
    const { w, a, b } = setup();
    w.ent.grantAddOn(a.companyId, "GPS", null);
    expect(addOnOf((await getAddOns(w, b.ownerId)).body, "GPS")?.state).toBe("AVAILABLE");
    expect((await addOnAction(w, b.ownerId, "GPS", "deactivate")).status).toBe(409);
    expect(addOnOf((await getAddOns(w, a.ownerId)).body, "GPS")?.state).toBe("ACTIVE");
  });
});

describe("POST /api/billing/request", () => {
  it("creates an add-on lead for the session's company and user, with a normalised phone and trimmed note", async () => {
    const { w, a } = setup();
    const result = await sendRequest(w, a.ownerId, { kind: "ADDON", code: "GPS", ...CONTACT });
    expect(result.status).toBe(201);
    expect(result.body).toEqual({ leadId: "lead_1", kind: "ADDON", status: "NEW" });
    expect(w.leads).toHaveLength(1);
    expect(w.leads[0]).toMatchObject({
      companyId: a.companyId,
      requestedById: a.ownerId,
      kind: "ADDON",
      addOnCode: "GPS",
      contactName: "Aziz",
      contactPhone: "+998900000001",
      note: "Call after 10:00",
    });
    const list = await getAddOns(w, a.ownerId);
    expect(addOnOf(list.body, "GPS")?.state).toBe("REQUESTED");
  });

  it("stores an empty note as null and records an enterprise request without an add-on code", async () => {
    const { w, a } = setup();
    const result = await sendRequest(w, a.ownerId, { kind: "ENTERPRISE", ...CONTACT, note: "" });
    expect(result.status).toBe(201);
    expect(result.body).toMatchObject({ kind: "ENTERPRISE", status: "NEW" });
    expect(w.leads[0]).toMatchObject({ kind: "ENTERPRISE", addOnCode: null, note: null });
  });

  it("refuses a second open request for the same add-on", async () => {
    const { w, a } = setup();
    await sendRequest(w, a.ownerId, { kind: "ADDON", code: "ROUTING", ...CONTACT });
    const second = await sendRequest(w, a.ownerId, { kind: "ADDON", code: "ROUTING", ...CONTACT });
    expect(second.status).toBe(409);
    expect(second.body).toMatchObject({ error: { code: "ALREADY_REQUESTED" } });
    expect(w.leads).toHaveLength(1);
  });

  it("validates the body", async () => {
    const { w, a } = setup();
    const shortName = await sendRequest(w, a.ownerId, { kind: "ENTERPRISE", ...CONTACT, contactName: "A" });
    const badPhone = await sendRequest(w, a.ownerId, { kind: "ENTERPRISE", ...CONTACT, contactPhone: "123" });
    const noCode = await sendRequest(w, a.ownerId, { kind: "ADDON", ...CONTACT });
    const badKind = await sendRequest(w, a.ownerId, { kind: "OTHER", ...CONTACT });
    for (const result of [shortName, badPhone, noCode, badKind]) {
      expect(result.status).toBe(400);
      expect(result.body).toMatchObject({ error: { code: "VALIDATION_FAILED" } });
    }
    expect(w.leads).toHaveLength(0);
  });

  it("stays open for an expired company", async () => {
    const { w, a } = setup();
    w.ent.setSubscription(a.companyId, { status: "EXPIRED" });
    const result = await sendRequest(w, a.ownerId, { kind: "ADDON", code: "ANALYTICS", ...CONTACT });
    expect(result.status).toBe(201);
  });

  it("keeps the leads of company A and company B apart", async () => {
    const { w, a, b } = setup();
    await sendRequest(w, a.ownerId, { kind: "ADDON", code: "GPS", ...CONTACT });
    const forB = await getAddOns(w, b.ownerId);
    expect(addOnOf(forB.body, "GPS")?.state).toBe("AVAILABLE");

    const requestB = await sendRequest(w, b.ownerId, { kind: "ADDON", code: "GPS", ...CONTACT });
    expect(requestB.status).toBe(201);
    expect(w.leads.map((lead) => lead.companyId)).toEqual([a.companyId, b.companyId]);
    expect(w.leads.map((lead) => lead.requestedById)).toEqual([a.ownerId, b.ownerId]);
  });
});
