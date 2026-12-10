import { describe, expect, it, vi } from "vitest";
import { hasAnalyticsAddOn, type SubscriptionReader } from "./addon-gate";

const now = new Date("2026-12-09T04:00:00.000Z");

function reader(value: unknown) {
  const findUnique = vi.fn(async () => value);
  return { db: { subscription: { findUnique } } as unknown as SubscriptionReader, findUnique };
}

const active = { status: "ACTIVE", trialEndsAt: null, addOns: [{ id: "x" }] };

describe("hasAnalyticsAddOn", () => {
  it("is true for an active subscription with the add-on, scoped by company and add-on code", async () => {
    const { db, findUnique } = reader(active);
    expect(await hasAnalyticsAddOn("company-a", db, now)).toBe(true);
    const args = JSON.stringify(findUnique.mock.calls[0]);
    expect(args).toContain('"where":{"companyId":"company-a"}');
    expect(args).toContain('"code":"ANALYTICS"');
  });

  it.each([
    ["no subscription", null],
    ["no add-on", { ...active, addOns: [] }],
    ["expired subscription", { ...active, status: "EXPIRED" }],
    ["ended trial", { ...active, status: "TRIAL", trialEndsAt: new Date("2026-12-01T00:00:00.000Z") }],
  ])("is false with %s", async (_name, value) => {
    expect(await hasAnalyticsAddOn("company-a", reader(value).db, now)).toBe(false);
  });
});