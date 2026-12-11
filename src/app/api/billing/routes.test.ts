import { beforeEach, describe, expect, it, vi } from "vitest";
import { isProtectedPath } from "@/lib/auth-paths";
import type { BillingDeps } from "@/server/plans/billing-ports";
import { createBillingWorld, type BillingWorld } from "../../../../tests/helpers/billing";
import { bodyOf, jsonRequest } from "../../../../tests/helpers/memory";
import * as addonsRoute from "./addons/route";
import * as requestRoute from "./request/route";
import * as subscriptionRoute from "./subscription/route";

const holder = vi.hoisted(() => ({ deps: undefined as unknown as BillingDeps }));

vi.mock("@/server/plans/billing-deps", () => ({ getBillingDeps: () => holder.deps }));

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const methodsOf = (module: object): string[] => Object.keys(module).filter((key) => HTTP_METHODS.includes(key)).sort();

const CONTACT = { contactName: "Aziz", contactPhone: "+998 90 000 00 01", note: "" };

let w: BillingWorld;
let a: { companyId: string; ownerId: string };
let b: { companyId: string; ownerId: string };

beforeEach(() => {
  w = createBillingWorld();
  a = w.addCompany("A", "+998900000001");
  b = w.addCompany("B", "+998900000002");
  holder.deps = w.deps;
});

async function call(
  handler: (request: Request) => Promise<Response>,
  method: string,
  path: string,
  userId: string,
  body?: unknown,
) {
  const cookie = await w.auth.cookieFor(userId);
  const response = await handler(jsonRequest(method, path, { cookie, body }));
  return { status: response.status, body: await bodyOf(response) };
}

describe("route modules", () => {
  it("export only the intended HTTP methods", () => {
    expect(methodsOf(subscriptionRoute)).toEqual(["GET", "POST"]);
    expect(methodsOf(addonsRoute)).toEqual(["GET", "POST"]);
    expect(methodsOf(requestRoute)).toEqual(["POST"]);
  });

  it("run on the node runtime and are never cached", () => {
    for (const route of [subscriptionRoute, addonsRoute, requestRoute]) {
      expect(route.runtime).toBe("nodejs");
      expect(route.dynamic).toBe("force-dynamic");
    }
  });
});

describe("route wiring", () => {
  it("answers 401 without a session on every method", async () => {
    expect((await subscriptionRoute.GET(jsonRequest("GET", "/api/billing/subscription"))).status).toBe(401);
    expect((await addonsRoute.GET(jsonRequest("GET", "/api/billing/addons"))).status).toBe(401);
    expect((await subscriptionRoute.POST(jsonRequest("POST", "/api/billing/subscription", { body: { planCode: "STARTER" } }))).status).toBe(401);
    expect((await addonsRoute.POST(jsonRequest("POST", "/api/billing/addons", { body: { code: "GPS", action: "activate" } }))).status).toBe(401);
    expect((await requestRoute.POST(jsonRequest("POST", "/api/billing/request", { body: { kind: "ENTERPRISE", ...CONTACT } }))).status).toBe(401);
  });

  it("serves the subscription and buys a plan for the session's company only", async () => {
    const before = await call(subscriptionRoute.GET, "GET", "/api/billing/subscription", a.ownerId);
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({ subscription: { planCode: "TRIAL", status: "TRIAL" } });

    const bought = await call(subscriptionRoute.POST, "POST", "/api/billing/subscription", a.ownerId, {
      planCode: "STARTER",
      companyId: b.companyId,
    });
    expect(bought.status).toBe(200);
    expect(bought.body).toMatchObject({ status: "ACTIVE", planCode: "STARTER" });

    const forB = await call(subscriptionRoute.GET, "GET", `/api/billing/subscription?companyId=${a.companyId}`, b.ownerId);
    expect(forB.body).toMatchObject({ subscription: { planCode: "TRIAL", status: "TRIAL" } });
    expect(w.activations.map((entry) => entry.companyId)).toEqual([a.companyId]);
  });

  it("lists and changes add-ons per company", async () => {
    const activated = await call(addonsRoute.POST, "POST", "/api/billing/addons", a.ownerId, { code: "GPS", action: "activate" });
    expect(activated.status).toBe(200);

    const states = async (userId: string) => {
      const result = await call(addonsRoute.GET, "GET", "/api/billing/addons", userId);
      return Object.fromEntries((result.body.addOns as Array<{ code: string; state: string }>).map((entry) => [entry.code, entry.state]));
    };
    expect((await states(a.ownerId)).GPS).toBe("ACTIVE");
    expect((await states(b.ownerId)).GPS).toBe("AVAILABLE");
  });

  it("creates leads for the session's company and user", async () => {
    const result = await call(requestRoute.POST, "POST", "/api/billing/request", a.ownerId, {
      kind: "ADDON",
      code: "ROUTING",
      ...CONTACT,
    });
    expect(result.status).toBe(201);
    expect(w.leads).toHaveLength(1);
    expect(w.leads[0]).toMatchObject({ companyId: a.companyId, requestedById: a.ownerId, addOnCode: "ROUTING" });

    const second = await call(requestRoute.POST, "POST", "/api/billing/request", b.ownerId, {
      kind: "ADDON",
      code: "ROUTING",
      ...CONTACT,
    });
    expect(second.status).toBe(201);
    expect(w.leads.map((lead) => lead.companyId)).toEqual([a.companyId, b.companyId]);
  });
});

describe("billing page path", () => {
  it("is protected like the rest of settings", () => {
    expect(isProtectedPath("/settings/billing")).toBe(true);
    expect(isProtectedPath("/settings/billing/anything")).toBe(true);
  });
});