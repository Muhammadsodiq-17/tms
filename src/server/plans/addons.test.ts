import type { AddOnCode } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { ADD_ONS } from "@/lib/catalog";
import { createEntitlementWorld, DAY_MS, makePlan, type EntitlementWorld } from "../../../tests/helpers/entitlements";
import {
  activateAddOn,
  deactivateAddOn,
  listAddOns,
  requestAddOn,
  requestEnterpriseContact,
  type AddOnDeps,
  type AddOnRepo,
  type LeadRecord,
} from "./addons";
import { hasFeature } from "./entitlements";

const CONTACT = { contactName: "Aziz", contactPhone: "+998900000001", note: "Call after 10:00" };

function createMemoryAddOnRepo(world: EntitlementWorld) {
  const leads: Array<LeadRecord & { companyId: string; requestedById: string }> = [];
  const calls = { activate: 0, deactivate: 0 };
  let seq = 0;
  const isActive = (expiresAt: Date | null): boolean => expiresAt === null || expiresAt.getTime() > world.clock.value;

  const repo: AddOnRepo = {
    async listCatalog() {
      return ADD_ONS.map((entry) => ({
        code: entry.code,
        name: entry.name,
        monthlyPriceMinor: entry.monthlyPriceMinor,
        currency: entry.currency,
      }));
    },
    async openLeadCodes(companyId) {
      return leads
        .filter((lead) => lead.companyId === companyId && (lead.status === "NEW" || lead.status === "CONTACTED"))
        .flatMap((lead) => (lead.addOnCode === null ? [] : [lead.addOnCode]));
    },
    async createLead(companyId, input) {
      seq += 1;
      const stored = {
        id: `lead_${seq}`,
        companyId,
        requestedById: input.requestedById,
        kind: input.kind,
        addOnCode: input.addOnCode,
        status: "NEW" as const,
        contactName: input.contactName,
        contactPhone: input.contactPhone,
        note: input.note,
        createdAt: new Date(world.clock.value),
      };
      leads.push(stored);
      const { companyId: _company, requestedById: _by, ...record } = stored;
      return record;
    },
    async activate(companyId, code, _now) {
      calls.activate += 1;
      const record = await world.deps.entitlements.read(companyId);
      if (record === null) return "no_subscription";
      const row = record.addOns.find((addOn) => addOn.code === code);
      if (row !== undefined && isActive(row.expiresAt)) return "already_active";
      world.grantAddOn(companyId, code, null);
      for (const lead of leads) {
        if (lead.companyId === companyId && lead.addOnCode === code && lead.status !== "CLOSED") lead.status = "CLOSED";
      }
      return "activated";
    },
    async deactivate(companyId, code, now) {
      calls.deactivate += 1;
      const record = await world.deps.entitlements.read(companyId);
      if (record === null) return "no_subscription";
      const row = record.addOns.find((addOn) => addOn.code === code);
      if (row === undefined || !isActive(row.expiresAt)) return "not_active";
      world.grantAddOn(companyId, code, now);
      return "deactivated";
    },
  };
  return { repo, leads, calls };
}

function setup(options: { allowStubActivation?: boolean } = {}) {
  const world = createEntitlementWorld();
  world.setSubscription("company-a");
  world.setSubscription("company-b");
  const memory = createMemoryAddOnRepo(world);
  const deps: AddOnDeps = {
    ...world.deps,
    addOns: memory.repo,
    allowStubActivation: options.allowStubActivation ?? true,
  };
  return { world, deps, ...memory };
}

describe("listAddOns", () => {
  it("lists the catalogue with prices from the catalogue and every add-on available", async () => {
    const { deps } = setup();
    const views = await listAddOns(deps, "company-a");
    expect(views.map((view) => view.code)).toEqual(ADD_ONS.map((entry) => entry.code));
    const gps = views.find((view) => view.code === "GPS");
    expect(gps).toMatchObject({
      state: "AVAILABLE",
      monthlyPriceMinor: ADD_ONS.find((entry) => entry.code === "GPS")?.monthlyPriceMinor,
      activeUntil: null,
    });
    expect(views.every((view) => view.state === "AVAILABLE")).toBe(true);
  });

  it("marks an add-on as included when the plan already has the feature", async () => {
    const { world, deps } = setup();
    world.setSubscription("company-a", { plan: makePlan("ENTERPRISE", { includesGps: true }) });
    const views = await listAddOns(deps, "company-a");
    expect(views.find((view) => view.code === "GPS")?.state).toBe("INCLUDED");
    expect(views.find((view) => view.code === "ROUTING")?.state).toBe("AVAILABLE");
  });

  it("works for a company without a subscription", async () => {
    const { world, deps } = setup();
    world.clearSubscription("company-a");
    const views = await listAddOns(deps, "company-a");
    expect(views.every((view) => view.state === "AVAILABLE")).toBe(true);
  });
});

describe("request", () => {
  it("creates a NEW lead and does not grant access", async () => {
    const { world, deps, leads } = setup();
    const lead = await requestAddOn(deps, "company-a", "user-1", "GPS", CONTACT);
    expect(lead).toMatchObject({ kind: "ADDON", addOnCode: "GPS", status: "NEW", ...CONTACT });
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ companyId: "company-a", requestedById: "user-1" });
    expect(await hasFeature(world.deps, "company-a", "gps")).toBe(false);
    expect((await listAddOns(deps, "company-a")).find((view) => view.code === "GPS")?.state).toBe("REQUESTED");
  });

  it("refuses a second request while one is open", async () => {
    const { deps, leads } = setup();
    await requestAddOn(deps, "company-a", "user-1", "GPS", CONTACT);
    await expect(requestAddOn(deps, "company-a", "user-1", "GPS", CONTACT)).rejects.toMatchObject({
      status: 409,
      code: "ALREADY_REQUESTED",
    });
    expect(leads).toHaveLength(1);
  });

  it("refuses an add-on the plan already includes", async () => {
    const { world, deps } = setup();
    world.setSubscription("company-a", { plan: makePlan("ENTERPRISE", { includesRouting: true }) });
    await expect(requestAddOn(deps, "company-a", "user-1", "ROUTING", CONTACT)).rejects.toMatchObject({
      status: 409,
      code: "INCLUDED_IN_PLAN",
    });
  });

  it("refuses an add-on that is already active", async () => {
    const { deps } = setup();
    await activateAddOn(deps, "company-a", "GPS", "stub");
    await expect(requestAddOn(deps, "company-a", "user-1", "GPS", CONTACT)).rejects.toMatchObject({
      status: 409,
      code: "ALREADY_ACTIVE",
    });
  });

  it("answers 404 for a code that is not in the catalogue", async () => {
    const { deps } = setup();
    const unknown = "NOPE" as AddOnCode;
    await expect(requestAddOn(deps, "company-a", "user-1", unknown, CONTACT)).rejects.toMatchObject({
      status: 404,
      code: "ADDON_NOT_FOUND",
    });
  });

  it("stays open for an expired company", async () => {
    const { world, deps } = setup();
    world.setSubscription("company-a", { status: "EXPIRED" });
    const lead = await requestAddOn(deps, "company-a", "user-1", "ANALYTICS", CONTACT);
    expect(lead.status).toBe("NEW");
  });

  it("records an enterprise contact request as a lead without an add-on code", async () => {
    const { deps, leads } = setup();
    const lead = await requestEnterpriseContact(deps, "company-a", "user-1", CONTACT);
    expect(lead).toMatchObject({ kind: "ENTERPRISE", addOnCode: null, status: "NEW" });
    expect(leads[0]?.companyId).toBe("company-a");
    expect((await listAddOns(deps, "company-a")).every((view) => view.state === "AVAILABLE")).toBe(true);
  });
});

describe("activate and deactivate", () => {
  it("activates through the stub, grants the feature and closes the open lead", async () => {
    const { world, deps, leads } = setup();
    await requestAddOn(deps, "company-a", "user-1", "GPS", CONTACT);
    await activateAddOn(deps, "company-a", "GPS", "stub");
    expect(await hasFeature(world.deps, "company-a", "gps")).toBe(true);
    expect(leads[0]?.status).toBe("CLOSED");
    expect((await listAddOns(deps, "company-a")).find((view) => view.code === "GPS")).toMatchObject({
      state: "ACTIVE",
      activeUntil: null,
    });
  });

  it("refuses a second activation", async () => {
    const { deps } = setup();
    await activateAddOn(deps, "company-a", "GPS", "stub");
    await expect(activateAddOn(deps, "company-a", "GPS", "stub")).rejects.toMatchObject({
      status: 409,
      code: "ALREADY_ACTIVE",
    });
  });

  it("refuses the stub outside development and does not touch the repo", async () => {
    const { world, deps, calls } = setup({ allowStubActivation: false });
    await expect(activateAddOn(deps, "company-a", "GPS", "stub")).rejects.toMatchObject({
      status: 403,
      code: "STUB_NOT_ALLOWED",
    });
    expect(calls.activate).toBe(0);
    expect(await hasFeature(world.deps, "company-a", "gps")).toBe(false);
  });

  it("still allows a manual activation when the stub is disabled", async () => {
    const { world, deps } = setup({ allowStubActivation: false });
    await activateAddOn(deps, "company-a", "ANALYTICS", "manual");
    expect(await hasFeature(world.deps, "company-a", "analytics")).toBe(true);
  });

  it("refuses to activate an add-on the plan includes", async () => {
    const { world, deps } = setup();
    world.setSubscription("company-a", { plan: makePlan("ENTERPRISE", { includesInventory: true }) });
    await expect(activateAddOn(deps, "company-a", "INVENTORY", "stub")).rejects.toMatchObject({
      status: 409,
      code: "INCLUDED_IN_PLAN",
    });
  });

  it("answers 402 when the company has no subscription", async () => {
    const { world, deps } = setup();
    world.clearSubscription("company-a");
    await expect(activateAddOn(deps, "company-a", "GPS", "stub")).rejects.toMatchObject({
      status: 402,
      code: "NO_SUBSCRIPTION",
    });
  });

  it("deactivates, drops the feature, keeps history, and can be activated again", async () => {
    const { world, deps } = setup();
    await activateAddOn(deps, "company-a", "ROUTING", "stub");
    expect(await hasFeature(world.deps, "company-a", "routing")).toBe(true);

    await deactivateAddOn(deps, "company-a", "ROUTING");
    expect(await hasFeature(world.deps, "company-a", "routing")).toBe(false);
    await expect(deactivateAddOn(deps, "company-a", "ROUTING")).rejects.toMatchObject({
      status: 409,
      code: "NOT_ACTIVE",
    });

    world.clock.value += DAY_MS;
    await activateAddOn(deps, "company-a", "ROUTING", "stub");
    expect(await hasFeature(world.deps, "company-a", "routing")).toBe(true);
  });

  it("answers 404 when deactivating an unknown code and 402 without a subscription", async () => {
    const { world, deps } = setup();
    await expect(deactivateAddOn(deps, "company-a", "NOPE" as AddOnCode)).rejects.toMatchObject({ status: 404 });
    world.clearSubscription("company-a");
    await expect(deactivateAddOn(deps, "company-a", "GPS")).rejects.toMatchObject({ status: 402 });
  });
});

describe("company isolation", () => {
  it("never lets company A change or see company B", async () => {
    const { world, deps, leads } = setup();
    await requestAddOn(deps, "company-a", "user-a", "GPS", CONTACT);
    await activateAddOn(deps, "company-a", "ANALYTICS", "stub");

    expect(await hasFeature(world.deps, "company-a", "analytics")).toBe(true);
    expect(await hasFeature(world.deps, "company-b", "analytics")).toBe(false);

    const viewsB = await listAddOns(deps, "company-b");
    expect(viewsB.every((view) => view.state === "AVAILABLE")).toBe(true);

    await requestAddOn(deps, "company-b", "user-b", "GPS", CONTACT);
    expect(leads.filter((lead) => lead.companyId === "company-a")).toHaveLength(1);
    expect(leads.filter((lead) => lead.companyId === "company-b")).toHaveLength(1);

    await deactivateAddOn(deps, "company-a", "ANALYTICS");
    await expect(deactivateAddOn(deps, "company-b", "ANALYTICS")).rejects.toMatchObject({ code: "NOT_ACTIVE" });
  });
});
