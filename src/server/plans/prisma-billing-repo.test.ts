import type { SubscriptionStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { createPrismaBillingRepo, type BillingDb } from "./prisma-billing-repo";

const NOW = new Date("2026-12-10T12:00:00.000Z");
const DAY_MS = 86_400_000;

interface Call {
  name: string;
  args: unknown;
}

interface FakeOptions {
  plan?: { id: string } | null;
  subscription?: { status: SubscriptionStatus; currentPeriodEnd: Date } | null;
  planRows?: unknown[];
}

function createFakeDb(options: FakeOptions = {}) {
  const calls: Call[] = [];
  const record =
    <T>(name: string, result: T) =>
    async (args: unknown): Promise<T> => {
      calls.push({ name, args });
      return result;
    };
  const db = {
    plan: {
      findMany: record("plan.findMany", options.planRows ?? []),
      findFirst: record("plan.findFirst", options.plan === undefined ? { id: "plan-1" } : options.plan),
    },
    subscription: {
      findUnique: record(
        "subscription.findUnique",
        options.subscription === undefined
          ? { status: "TRIAL" as SubscriptionStatus, currentPeriodEnd: new Date(NOW.getTime() + 5 * DAY_MS) }
          : options.subscription,
      ),
      update: record("subscription.update", {}),
    },
  };
  return { db: db as unknown as BillingDb, calls };
}

const find = (calls: Call[], name: string): Call | undefined => calls.find((call) => call.name === name);

describe("listPlans", () => {
  it("reads only active plans in catalogue order", async () => {
    const rows = [{ code: "STARTER" }];
    const { db, calls } = createFakeDb({ planRows: rows });
    expect(await createPrismaBillingRepo(db).listPlans()).toEqual(rows);
    expect(find(calls, "plan.findMany")?.args).toMatchObject({ where: { isActive: true }, orderBy: { sortOrder: "asc" } });
  });
});

describe("activatePlan", () => {
  it("answers plan_not_found and touches no subscription", async () => {
    const { db, calls } = createFakeDb({ plan: null });
    expect(await createPrismaBillingRepo(db).activatePlan("company-a", "NOPE", NOW, 30)).toBe("plan_not_found");
    expect(calls.map((call) => call.name)).toEqual(["plan.findFirst"]);
  });

  it("answers no_subscription and writes nothing", async () => {
    const { db, calls } = createFakeDb({ subscription: null });
    expect(await createPrismaBillingRepo(db).activatePlan("company-a", "STARTER", NOW, 30)).toBe("no_subscription");
    expect(find(calls, "subscription.update")).toBeUndefined();
  });

  it("moves a trial to the plan for 30 days from now and clears the trial and expiry dates", async () => {
    const { db, calls } = createFakeDb();
    expect(await createPrismaBillingRepo(db).activatePlan("company-a", "STARTER", NOW, 30)).toBe("activated");
    expect(find(calls, "subscription.update")?.args).toEqual({
      where: { companyId: "company-a" },
      data: {
        planId: "plan-1",
        status: "ACTIVE",
        currentPeriodStart: NOW,
        currentPeriodEnd: new Date(NOW.getTime() + 30 * DAY_MS),
        trialEndsAt: null,
        expiredAt: null,
      },
    });
  });

  it("extends a running paid period instead of cutting it short", async () => {
    const periodEnd = new Date(NOW.getTime() + 10 * DAY_MS);
    const { db, calls } = createFakeDb({ subscription: { status: "ACTIVE", currentPeriodEnd: periodEnd } });
    await createPrismaBillingRepo(db).activatePlan("company-a", "BUSINESS", NOW, 30);
    expect(find(calls, "subscription.update")?.args).toMatchObject({
      data: { currentPeriodEnd: new Date(periodEnd.getTime() + 30 * DAY_MS) },
    });
  });

  it("starts from now when the paid period already ended or the subscription is expired", async () => {
    for (const subscription of [
      { status: "ACTIVE" as const, currentPeriodEnd: new Date(NOW.getTime() - DAY_MS) },
      { status: "EXPIRED" as const, currentPeriodEnd: new Date(NOW.getTime() + DAY_MS) },
    ]) {
      const { db, calls } = createFakeDb({ subscription });
      await createPrismaBillingRepo(db).activatePlan("company-a", "STARTER", NOW, 30);
      expect(find(calls, "subscription.update")?.args).toMatchObject({
        data: { currentPeriodEnd: new Date(NOW.getTime() + 30 * DAY_MS) },
      });
    }
  });

  it("scopes both subscription queries to the given company only", async () => {
    const { db, calls } = createFakeDb();
    await createPrismaBillingRepo(db).activatePlan("company-a", "STARTER", NOW, 30);
    expect(find(calls, "subscription.findUnique")?.args).toMatchObject({ where: { companyId: "company-a" } });
    expect(find(calls, "subscription.update")?.args).toMatchObject({ where: { companyId: "company-a" } });
    expect(JSON.stringify(calls)).not.toContain("company-b");
  });
});