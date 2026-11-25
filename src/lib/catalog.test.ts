import { AddOnCode } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { ADD_ONS, PLANS, PLAN_CODES } from "./catalog";

describe("plan catalogue", () => {
  it("lists every plan code once, in order", () => {
    expect(PLANS.map((plan) => plan.code)).toEqual([...PLAN_CODES]);
  });

  it("starts with a free trial plan with a small vehicle limit", () => {
    const trial = PLANS[0];
    expect(trial?.code).toBe("TRIAL");
    expect(trial?.monthlyPriceMinor).toBe(0n);
    expect(trial?.trialDays).toBeGreaterThan(0);
    expect(trial?.maxVehicles).toBeLessThanOrEqual(5);
  });

  it("has strictly increasing vehicle limits and non-decreasing prices", () => {
    for (let index = 1; index < PLANS.length; index += 1) {
      const previous = PLANS[index - 1];
      const current = PLANS[index];
      expect(current).toBeDefined();
      expect(previous).toBeDefined();
      if (current === undefined || previous === undefined) continue;
      expect(current.maxVehicles).toBeGreaterThan(previous.maxVehicles);
      expect(current.monthlyPriceMinor >= previous.monthlyPriceMinor).toBe(true);
      expect(current.sortOrder).toBeGreaterThan(previous.sortOrder);
    }
  });

  it("gives only the trial plan a trial period", () => {
    for (const plan of PLANS) {
      if (plan.code === "TRIAL") continue;
      expect(plan.trialDays).toBe(0);
    }
  });
});

describe("add-on catalogue", () => {
  it("covers every AddOnCode exactly once", () => {
    const codes = ADD_ONS.map((addOn) => addOn.code).sort();
    expect(codes).toEqual(Object.values(AddOnCode).sort());
  });

  it("has positive integer prices", () => {
    for (const addOn of ADD_ONS) {
      expect(addOn.monthlyPriceMinor > 0n).toBe(true);
    }
  });
});