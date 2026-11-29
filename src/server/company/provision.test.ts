import { describe, expect, it } from "vitest";
import { buildProvisioning } from "./provision";

const now = new Date("2026-11-25T12:00:00.000Z");

describe("buildProvisioning", () => {
  const result = buildProvisioning({ companyId: "company_1", ownerId: "user_1", now, trialDays: 14 });

  it("opens a trial window of the plan length starting now", () => {
    expect(result.trial.startsAt).toEqual(now);
    expect(result.trial.endsAt.toISOString()).toBe("2026-12-09T12:00:00.000Z");
  });

  it("builds the full permission matrix for the new company only", () => {
    expect(result.permissionRows).toHaveLength(6 * 13 * 3);
    expect(result.permissionRows.every((row) => row.companyId === "company_1")).toBe(true);
    expect(result.permissionRows.filter((row) => row.role === "OWNER").every((row) => row.allowed)).toBe(true);
  });

  it("includes vehicle kinds, cargo categories and explicit compatibility rules", () => {
    expect(result.vehicleKinds).toHaveLength(8);
    expect(result.cargoCategories).toHaveLength(9);
    expect(result.cargoRules).toHaveLength(8 * 8);
    expect(result.cargoRules.filter((rule) => rule.categoryCode === "FUEL" && rule.allowed).map((r) => r.kindCode)).toEqual([
      "TANKER",
    ]);
  });

  it("starts onboarding and a warn-only document policy", () => {
    expect(result.onboarding).toEqual({ completedSteps: [], currentStep: "company_profile" });
    expect(result.documentPolicy.mode).toBe("WARN_ONLY");
    expect(result.documentPolicy.requiredTypes.length).toBeGreaterThan(0);
  });

  it("creates one notification preference per channel for the owner", () => {
    expect(result.ownerNotificationPreferences).toHaveLength(5);
    expect(result.ownerNotificationPreferences.every((p) => p.userId === "user_1" && p.companyId === "company_1")).toBe(true);
    expect(result.ownerNotificationPreferences.find((p) => p.channel === "IN_APP")?.enabled).toBe(true);
  });
});