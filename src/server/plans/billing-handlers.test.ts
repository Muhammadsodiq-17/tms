import { describe, expect, it } from "vitest";
import { ADD_ONS, PLANS } from "@/lib/catalog";
import { createLiveCardProvider, type CardPaymentProvider } from "@/server/billing/providers";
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
  it("pays through the stub, activates the plan for 30 days and leaves other companies alone", async () => {
    const { w, a, b } = setup();
    const { status, body } = await buyPlan(w, a.ownerId, "STARTER");
    expect(status).toBe(200);
    expect(body).toMatchObject({
      status: "ACTIVE",
      planCode: "STARTER",
      subscription: {
        planCode: "STARTER",
        status: "ACTIVE",
        readOnly: false,
        banner: { kind: "none" },
        currentPeriodEnd: new Date(w.ent.clock.value + 30 * DAY_MS).toISOString(),
      },
    });
    expect(w.activations).toEqual([{ companyId: a.companyId, planCode: "STARTER", periodDays: 30 }]);
    expect(w.checkouts).toHaveLength(1);
    expect(w.checkouts[0]).toMatchObject({
      companyId: a.companyId,
      amountMinor: PLANS.find((plan) => plan.code === "STARTER")?.monthlyPriceMinor,
      currency: "UZS",
    });
    expect(w.checkouts[0]?.reference.startsWith(`${a.companyId}-STARTER-`)).toBe(true);

    const other = await getSubscription(w, b.ownerId);
    expect(other.body).toMatchObject({ subscription: { planCode: "TRIAL", status: "TRIAL" } });
  });

  it("ignores a companyId in the body: the session decides", async () => {
    const { w, a, b } = setup();
    const result = await send(w, handleActivatePlan, "POST", "/api/billing/subscription", a.ownerId, {
      planCode: "BUSINESS",
      companyId: b.companyId,
    });
    expect(result.status).toBe(200);
    expect(w.activations.map((entry) => entry.companyId)).toEqual([a.companyId]);
    expect(w.checkouts.map((entry) => entry.companyId)).toEqual([a.companyId]);
  });

  it("refuses the trial plan and the enterprise plan before any checkout", async () => {
    const { w, a } = setup();
    const enterprise = await buyPlan(w, a.ownerId, "ENTERPRISE");
    expect(enterprise.status).toBe(409);
    expect(enterprise.body).toEqual({ error: { code: "PLAN_NOT_PURCHASABLE", planCode: "ENTERPRISE", contact: true } });
    const trial = await buyPlan(w, a.ownerId, "TRIAL");
    expect(trial.status).toBe(409);
    expect(w.checkouts).toHaveLength(0);
    expect(w.activations).toHaveLength(0);
  });

  it("rejects an unknown plan code", async () => {
    const { w, a } = setup();
    const result = await buyPlan(w, a.ownerId, "FREE");
    expect(result.status).toBe(400);
    expect(result.body).toMatchObject({ error: { code: "VALIDATION_FAILED" } });
  });

  it("refuses the stub outside development, before any checkout", async () => {
    const { w, a } = setup({ allowStubActivation: false });
    const result = await buyPlan(w, a.ownerId, "STARTER");
    expect(result.status).toBe(403);
    expect(result.body).toEqual({ error: { code: "STUB_NOT_ALLOWED" } });
    expect(w.checkouts).toHaveLength(0);
    expect(w.activations).toHaveLength(0);
  });

  it("answers 503 and activates nothing while the live provider is not configured", async () => {
    const { w, a } = setup({ allowStubActivation: false, payments: createLiveCardProvider() });
    const result = await buyPlan(w, a.ownerId, "STARTER");
    expect(result.status).toBe(503);
    expect(result.body).toEqual({
      error: { code: "PAYMENT_PROVIDER_UNAVAILABLE", reason: "LIVE_PAYMENT_PROVIDER_NOT_CONFIGURED" },
    });
    expect(w.activations).toHaveLength(0);
  });

  it("answers 202 with the checkout page and activates nothing while a payment is pending", async () => {
    const pending: CardPaymentProvider = {
      name: "live",
      async createCheckout() {
        return {
          ok: true,
          providerReference: "ref-1",
          status: "PENDING",
          checkoutUrl: "https://checkout.example.test/session/1",
        };
      },
    };
    const { w, a } = setup({ allowStubActivation: false, payments: pending });
    const result = await buyPlan(w, a.ownerId, "STARTER");
    expect(result.status).toBe(202);
    expect(result.body).toEqual({ status: "PENDING", checkoutUrl: "https://checkout.example.test/session/1" });
    expect(w.activations).toHaveLength(0);
    const state = await getSubscription(w, a.ownerId);
    expect(state.body).toMatchObject({ subscription: { status: "TRIAL" } });
  });

  it("takes no payment from a company without a subscription", async () => {
    const { w, a } = setup();
    w.ent.clearSubscription(a.companyId);
    const result = await buyPlan(w, a.ownerId, "STARTER");
    expect(result.status).toBe(402);
    expect(result.body).toEqual({ error: { code: "NO_SUBSCRIPTION", upgrade: true } });
    expect(w.checkouts).toHaveLength(0);
  });

  it("lets an expired company buy a plan: billing is never blocked by read-only", async () => {
    const { w, a } = setup();
    w.ent.setSubscription(a.companyId, { status: "EXPIRED" });
    const result = await buyPlan(w, a.ownerId, "BUSINESS");
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ subscription: { status: "ACTIVE", readOnly: false, planCode: "BUSINESS" } });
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

  it("activates and deactivates through the stub", async () => {
    const { w, a } = setup();
    const on = await addOnAction(w, a.ownerId, "GPS", "activate");
    expect(on.status).toBe(200);
    expect(addOnOf(on.body, "GPS")?.state).toBe("ACTIVE");

    const again = await addOnAction(w, a.ownerId, "GPS", "activate");
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ error: { code: "ALREADY_ACTIVE" } });

    const off = await addOnAction(w, a.ownerId, "GPS", "deactivate");
    expect(off.status).toBe(200);
    expect(addOnOf(off.body, "GPS")?.state).toBe("AVAILABLE");

    const offAgain = await addOnAction(w, a.ownerId, "GPS", "deactivate");
    expect(offAgain.status).toBe(409);
    expect(offAgain.body).toMatchObject({ error: { code: "NOT_ACTIVE" } });
  });

  it("refuses the stub outside development", async () => {
    const { w, a } = setup({ allowStubActivation: false });
    const result = await addOnAction(w, a.ownerId, "GPS", "activate");
    expect(result.status).toBe(403);
    expect(result.body).toEqual({ error: { code: "STUB_NOT_ALLOWED" } });
    const list = await getAddOns(w, a.ownerId);
    expect(addOnOf(list.body, "GPS")?.state).toBe("AVAILABLE");
  });

  it("rejects an unknown add-on code or action", async () => {
    const { w, a } = setup();
    expect((await addOnAction(w, a.ownerId, "NOPE", "activate")).status).toBe(400);
    expect((await addOnAction(w, a.ownerId, "GPS", "explode")).status).toBe(400);
  });

  it("keeps company A's add-ons away from company B", async () => {
    const { w, a, b } = setup();
    await addOnAction(w, a.ownerId, "GPS", "activate");
    const forB = await getAddOns(w, b.ownerId);
    expect(addOnOf(forB.body, "GPS")?.state).toBe("AVAILABLE");
    const deactivateForB = await addOnAction(w, b.ownerId, "GPS", "deactivate");
    expect(deactivateForB.status).toBe(409);
    const forA = await getAddOns(w, a.ownerId);
    expect(addOnOf(forA.body, "GPS")?.state).toBe("ACTIVE");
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