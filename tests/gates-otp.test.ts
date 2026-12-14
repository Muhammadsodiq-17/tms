import { describe, expect, it } from "vitest";
import { handleRequestOtp, handleVerifyOtp } from "@/server/auth/handlers";
import { hasFeature } from "@/server/plans/entitlements";
import type { EntitlementAddOn, EntitlementDeps } from "@/server/plans/ports";
import { APP_URL, createTestWorld } from "./helpers/memory";

const NOW = new Date("2026-12-01T00:00:00Z");

function deps(includesGps: boolean, addOns: EntitlementAddOn[] = []): EntitlementDeps {
  const plan = {
    code: "P", name: "P", includesGps, includesRouting: false, includesAnalytics: false,
    includesInventory: false, includesApiAccess: false, includesTelegram: false, includesSms: false,
  };
  const record = {
    status: "ACTIVE" as const, trialEndsAt: null, currentPeriodEnd: new Date("2027-01-01"), expiredAt: null, plan, addOns,
  };
  return { now: () => NOW, entitlements: { read: async () => record } };
}

const gps = (expiresAt: Date | null): EntitlementAddOn => ({ code: "GPS", activatedAt: new Date("2026-01-01"), expiresAt });

describe("plan and add-on gates", () => {
  it("opens GPS by plan or live add-on only", async () => {
    expect(await hasFeature(deps(false), "c", "gps")).toBe(false);
    expect(await hasFeature(deps(true), "c", "gps")).toBe(true);
    expect(await hasFeature(deps(false, [gps(null)]), "c", "gps")).toBe(true);
    expect(await hasFeature(deps(false, [gps(new Date("2026-11-01"))]), "c", "gps")).toBe(false);
  });
});

const post = (body: unknown): Request =>
  new Request(`${APP_URL}/api/x`, {
    method: "POST",
    headers: { origin: APP_URL, "content-type": "application/json", "x-forwarded-for": "10.0.0.1" },
    body: JSON.stringify(body),
  });

describe("OTP limits", () => {
  it("limits code requests", async () => {
    const world = createTestWorld();
    const seen: number[] = [];
    for (let i = 0; i < 50; i += 1) seen.push((await handleRequestOtp(post({ phone: "+998901111111" }), world.deps)).status);
    expect(seen).toContain(429);
  });

  it("stops code guessing", async () => {
    const world = createTestWorld();
    const phone = "+998901111111";
    await handleRequestOtp(post({ phone }), world.deps);
    const wrong = world.lastCode(phone) === "000000" ? "111111" : "000000";
    const seen: number[] = [];
    for (let i = 0; i < 30; i += 1) seen.push((await handleVerifyOtp(post({ phone, code: wrong }), world.deps)).status);
    expect(seen).toContain(429);
    expect(seen).not.toContain(200);
  });
});