import { describe, expect, it, vi } from "vitest";
import { hasAddOn, type SubscriptionReader } from "./addon-gate";

const now = new Date("2026-12-04T06:00:00.000Z");

function reader(value: unknown) {
  const findUnique = vi.fn(async () => value);
  return { db: { subscription: { findUnique } } as unknown as SubscriptionReader, findUnique };
}

const active = { status: "ACTIVE", trialEndsAt: null, addOns: [{ id: "x" }] };

describe("hasAddOn", () => {
  it("is true for an active subscription with the add-on, scoped by company", async () => {
    const { db, findUnique } = reader(active);
    expect(await hasAddOn("company-a", "GPS", db, now)).toBe(true);
    expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: "company-a" } }));
  });

  it.each([
    ["no subscription", null],
    ["no add-on", { ...active, addOns: [] }],
    ["expired subscription", { ...active, status: "EXPIRED" }],
    ["ended trial", { ...active, status: "TRIAL", trialEndsAt: new Date("2026-12-01T00:00:00.000Z") }],
  ])("is false with %s", async (_name, value) => {
    expect(await hasAddOn("company-a", "GPS", reader(value).db, now)).toBe(false);
  });
});