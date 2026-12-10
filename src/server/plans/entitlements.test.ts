import { describe, expect, it } from "vitest";
import { createEntitlementWorld, DAY_MS, makePlan } from "../../../tests/helpers/entitlements";
import {
  assertWritable,
  deriveSubscriptionState,
  FEATURE_ADDON,
  FEATURE_PLAN_FLAG,
  getSubscriptionState,
  hasFeature,
  listFeatures,
  resolveFeatures,
} from "./entitlements";
import { FEATURES, type EntitlementRecord, type Feature, type PlanFlags } from "./ports";

const NOW = new Date("2026-12-10T12:00:00.000Z");

function planWith(...features: Feature[]) {
  const flags: Partial<PlanFlags> = {};
  for (const feature of features) flags[FEATURE_PLAN_FLAG[feature]] = true;
  return makePlan("TEST", flags);
}

function record(overrides: Partial<EntitlementRecord> = {}): EntitlementRecord {
  const end = new Date(NOW.getTime() + 14 * DAY_MS);
  return {
    status: "TRIAL",
    trialEndsAt: end,
    currentPeriodEnd: end,
    expiredAt: null,
    plan: makePlan(),
    addOns: [],
    ...overrides,
  };
}

describe("deriveSubscriptionState", () => {
  it("shows the days left for a running trial", () => {
    const state = deriveSubscriptionState(record(), NOW);
    expect(state).toMatchObject({ status: "TRIAL", readOnly: false, daysLeft: 14, banner: { kind: "trial", daysLeft: 14 } });
  });

  it("rounds a partial day up", () => {
    const end = new Date(NOW.getTime() + 60 * 60 * 1000);
    const state = deriveSubscriptionState(record({ trialEndsAt: end, currentPeriodEnd: end }), NOW);
    expect(state.daysLeft).toBe(1);
    expect(state.banner).toEqual({ kind: "trial", daysLeft: 1 });
  });

  it("treats the trial end as exclusive", () => {
    const state = deriveSubscriptionState(record({ trialEndsAt: NOW, currentPeriodEnd: NOW }), NOW);
    expect(state).toMatchObject({ status: "EXPIRED", readOnly: true, daysLeft: null });
    expect(state.banner).toEqual({ kind: "expired", endedAt: NOW });
  });

  it("uses the period end when a trial has no trial end date", () => {
    const state = deriveSubscriptionState(
      record({ trialEndsAt: null, currentPeriodEnd: new Date(NOW.getTime() - 1000) }),
      NOW,
    );
    expect(state.status).toBe("EXPIRED");
  });

  it("reports a stored EXPIRED status with its expiredAt, or the period end when that is missing", () => {
    const expiredAt = new Date("2026-12-01T00:00:00.000Z");
    const periodEnd = new Date("2026-11-30T00:00:00.000Z");
    const withDate = deriveSubscriptionState(
      record({ status: "EXPIRED", expiredAt, currentPeriodEnd: periodEnd }),
      NOW,
    );
    expect(withDate.banner).toEqual({ kind: "expired", endedAt: expiredAt });
    const without = deriveSubscriptionState(
      record({ status: "EXPIRED", expiredAt: null, currentPeriodEnd: periodEnd }),
      NOW,
    );
    expect(without.banner).toEqual({ kind: "expired", endedAt: periodEnd });
  });

  it("keeps an active subscription open until its period ends, then makes it read-only", () => {
    const open = deriveSubscriptionState(
      record({ status: "ACTIVE", trialEndsAt: null, currentPeriodEnd: new Date(NOW.getTime() + DAY_MS) }),
      NOW,
    );
    expect(open).toMatchObject({ status: "ACTIVE", readOnly: false, daysLeft: null, banner: { kind: "none" } });

    const periodEnd = new Date(NOW.getTime() - DAY_MS);
    const past = deriveSubscriptionState(
      record({ status: "ACTIVE", trialEndsAt: null, currentPeriodEnd: periodEnd }),
      NOW,
    );
    expect(past).toMatchObject({ status: "EXPIRED", readOnly: true });
    expect(past.banner).toEqual({ kind: "expired", endedAt: periodEnd });
  });
});

describe("hasFeature: every gate", () => {
  it.each(FEATURES)("%s comes from the plan flag and from nothing else", async (feature) => {
    const world = createEntitlementWorld();
    world.setSubscription("company-a", { plan: planWith(feature) });
    expect(await listFeatures(world.deps, "company-a")).toEqual([feature]);
    expect(await hasFeature(world.deps, "company-a", feature)).toBe(true);
    for (const other of FEATURES.filter((f) => f !== feature)) {
      expect(await hasFeature(world.deps, "company-a", other)).toBe(false);
    }
  });

  const addOnFeatures = FEATURES.filter((feature) => FEATURE_ADDON[feature] !== undefined);

  it.each(addOnFeatures)("%s comes from an active add-on", async (feature) => {
    const code = FEATURE_ADDON[feature];
    if (code === undefined) throw new Error("test setup: feature has no add-on");
    const world = createEntitlementWorld();
    world.setSubscription("company-a");
    expect(await hasFeature(world.deps, "company-a", feature)).toBe(false);
    world.grantAddOn("company-a", code);
    expect(await listFeatures(world.deps, "company-a")).toEqual([feature]);
  });

  it("has no add-on for telegram and sms: they come from the plan only", () => {
    expect(FEATURE_ADDON.telegram).toBeUndefined();
    expect(FEATURE_ADDON.sms).toBeUndefined();
  });

  it("combines plan flags and add-ons in the order of FEATURES", async () => {
    const world = createEntitlementWorld();
    world.setSubscription("company-a", { plan: planWith("gps", "telegram") });
    world.grantAddOn("company-a", "ROUTING");
    expect(await listFeatures(world.deps, "company-a")).toEqual(["gps", "routing", "telegram"]);
  });

  it("ignores an add-on that has ended, including one ending exactly now", async () => {
    const world = createEntitlementWorld();
    world.setSubscription("company-a");
    world.grantAddOn("company-a", "GPS", new Date(world.clock.value - 1000));
    world.grantAddOn("company-a", "ANALYTICS", new Date(world.clock.value));
    world.grantAddOn("company-a", "ROUTING", new Date(world.clock.value + DAY_MS));
    expect(await listFeatures(world.deps, "company-a")).toEqual(["routing"]);
  });

  it("is false without a subscription", async () => {
    const world = createEntitlementWorld();
    expect(await hasFeature(world.deps, "company-a", "gps")).toBe(false);
  });

  it("is false for a plan without the flag and without the add-on", async () => {
    const world = createEntitlementWorld();
    world.setSubscription("company-a");
    for (const feature of FEATURES) expect(await hasFeature(world.deps, "company-a", feature)).toBe(false);
  });

  it("is false for an expired subscription, even with a plan flag and an add-on", async () => {
    const world = createEntitlementWorld();
    world.setSubscription("company-a", { status: "EXPIRED", plan: planWith("gps") });
    world.grantAddOn("company-a", "ROUTING");
    expect(await listFeatures(world.deps, "company-a")).toEqual([]);
  });

  it("is false for a trial that ended, and for an active period that ended", async () => {
    const world = createEntitlementWorld();
    const ended = new Date(world.clock.value - 1000);
    world.setSubscription("trial-co", { plan: planWith("gps"), trialEndsAt: ended, currentPeriodEnd: ended });
    world.setSubscription("active-co", {
      status: "ACTIVE",
      trialEndsAt: null,
      currentPeriodEnd: ended,
      plan: planWith("gps"),
    });
    expect(await hasFeature(world.deps, "trial-co", "gps")).toBe(false);
    expect(await hasFeature(world.deps, "active-co", "gps")).toBe(false);
  });

  it("reads only the company it was asked about", async () => {
    const world = createEntitlementWorld();
    world.setSubscription("company-a", { plan: planWith("gps") });
    world.setSubscription("company-b");
    expect(await hasFeature(world.deps, "company-a", "gps")).toBe(true);
    expect(await hasFeature(world.deps, "company-b", "gps")).toBe(false);
    expect(world.reads).toEqual(["company-a", "company-b"]);
  });

  it("resolves features from a record without a repo", () => {
    expect(resolveFeatures(record({ plan: planWith("sms") }), NOW)).toEqual(["sms"]);
  });
});

describe("assertWritable", () => {
  it("lets a running trial write and returns its state", async () => {
    const world = createEntitlementWorld();
    world.setSubscription("company-a");
    const state = await assertWritable(world.deps, "company-a");
    expect(state).toMatchObject({ status: "TRIAL", readOnly: false });
  });

  it("blocks an expired company with a 402 and an upgrade hint", async () => {
    const world = createEntitlementWorld();
    world.setSubscription("company-a", { status: "EXPIRED" });
    await expect(assertWritable(world.deps, "company-a")).rejects.toMatchObject({
      status: 402,
      code: "SUBSCRIPTION_EXPIRED",
      details: { upgrade: true, planCode: "TRIAL", readOnly: true },
    });
  });

  it("follows the clock: open one millisecond before the trial end, blocked at the end", async () => {
    const world = createEntitlementWorld();
    world.setSubscription("company-a");
    world.clock.value += 14 * DAY_MS - 1;
    await expect(assertWritable(world.deps, "company-a")).resolves.toMatchObject({ readOnly: false });
    world.clock.value += 1;
    await expect(assertWritable(world.deps, "company-a")).rejects.toMatchObject({ status: 402, code: "SUBSCRIPTION_EXPIRED" });
  });

  it("blocks a company with no subscription", async () => {
    const world = createEntitlementWorld();
    await expect(assertWritable(world.deps, "company-a")).rejects.toMatchObject({
      status: 402,
      code: "NO_SUBSCRIPTION",
      details: { upgrade: true },
    });
  });

  it("blocks only the expired company, never another one", async () => {
    const world = createEntitlementWorld();
    world.setSubscription("company-a", { status: "EXPIRED" });
    world.setSubscription("company-b");
    await expect(assertWritable(world.deps, "company-a")).rejects.toMatchObject({ status: 402 });
    await expect(assertWritable(world.deps, "company-b")).resolves.toMatchObject({ readOnly: false });
  });

  it("keeps reading open: the state of an expired company is still returned for the banner", async () => {
    const world = createEntitlementWorld();
    world.setSubscription("company-a", { status: "EXPIRED" });
    const state = await getSubscriptionState(world.deps, "company-a");
    expect(state).toMatchObject({ status: "EXPIRED", readOnly: true });
    expect(state?.banner.kind).toBe("expired");
    expect(await getSubscriptionState(world.deps, "company-without-subscription")).toBeNull();
  });
});
