import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { createPrismaReportsRepo } from "./prisma-repos";

const FROM = new Date("2026-11-30T19:00:00.000Z");
const TO = new Date("2026-12-31T19:00:00.000Z");
const range = { from: FROM, to: TO };

function recordingDb() {
  const calls: Array<{ name: string; args: unknown }> = [];
  const model = (name: string) =>
    new Proxy(
      {},
      {
        get: (_target, method: string) => async (args: unknown) => {
          calls.push({ name: `${name}.${method}`, args });
          if (method === "findMany" || method === "groupBy") return [];
          if (method === "findFirst") return name === "company" ? { timezone: "Asia/Tashkent", baseCurrency: "UZS" } : null;
          if (method === "count") return 0;
          if (method === "aggregate") return { _sum: { totalMinor: null, appliedMinor: null } };
          return {};
        },
      },
    );
  const db = {
    company: model("company"),
    vehicle: model("vehicle"),
    driver: model("driver"),
    client: model("client"),
    order: model("order"),
    invoice: model("invoice"),
    invoiceItem: model("invoiceItem"),
    payment: model("payment"),
    expense: model("expense"),
  };
  return { db: db as unknown as PrismaClient, calls };
}

const text = (value: unknown): string => JSON.stringify(value);

describe("Prisma reports repository", () => {
  it("puts the company into every query and never writes", async () => {
    const { db, calls } = recordingDb();
    const repo = createPrismaReportsRepo(db);
    expect(await repo.company("company-a")).toEqual({ timezone: "Asia/Tashkent", baseCurrency: "UZS" });
    await repo.entityCounts("company-a");
    await repo.fleet("company-a");
    await repo.orderSnapshot("company-a", { now: FROM, dayEnd: TO });
    await repo.ordersByStatus("company-a", range);
    await repo.tripCount("company-a", range);
    await repo.revenue("company-a", range);
    await repo.expenses("company-a", range);
    await repo.expensesByCategory("company-a", range);
    await repo.received("company-a", range);
    await repo.pending("company-a");
    await repo.tripOrders("company-a", range, 10, 0);
    await repo.tripRevenue("company-a", ["o1"]);
    await repo.tripExpenses("company-a", ["o1"]);
    await repo.topClients("company-a", range, 5);
    await repo.topRoutes("company-a", range, 5);
    await repo.deliveries("company-a", range, 100);

    expect(calls.length).toBeGreaterThan(30);
    expect(text(calls[0].args)).toContain('"company-a"');
    for (const call of calls.slice(1)) {
      expect(text(call.args), call.name).toContain('"companyId":"company-a"');
      expect(call.name, call.name).toMatch(/\.(findMany|findFirst|count|groupBy|aggregate)$/);
    }
  });

  it("counts only issued, unvoided money", async () => {
    const { db, calls } = recordingDb();
    const repo = createPrismaReportsRepo(db);
    await repo.revenue("company-a", range);
    await repo.pending("company-a");
    await repo.received("company-a", range);
    const find = (name: string) => calls.filter((call) => call.name === name).map((call) => text(call.args));

    expect(find("invoice.groupBy")[0]).toContain('"status":{"in":["SENT","PARTIAL","PAID"]}');
    expect(find("invoice.groupBy")[0]).toContain('"issueDate":{"gte":"2026-11-30T19:00:00.000Z","lt":"2026-12-31T19:00:00.000Z"}');
    expect(find("invoice.aggregate").every((args) => args.includes('"status":{"in":["SENT","PARTIAL"]}'))).toBe(true);
    const payments = find("payment.aggregate");
    expect(payments).toHaveLength(8); // pending and received, four currencies each
    expect(payments.every((args) => args.includes('"voidedAt":null'))).toBe(true);
    expect(payments.some((args) => args.includes('"status":{"not":"VOID"}'))).toBe(true);
  });

  it("reads orders by planned dates and leaves cancelled trips out", async () => {
    const { db, calls } = recordingDb();
    const repo = createPrismaReportsRepo(db);
    await repo.tripCount("company-a", range);
    await repo.tripOrders("company-a", range, 10, 5);
    await repo.orderSnapshot("company-a", { now: FROM, dayEnd: TO });
    const orderCalls = calls.filter((call) => call.name.startsWith("order.")).map((call) => text(call.args));
    expect(orderCalls[0]).toContain('"status":{"not":"CANCELLED"}');
    expect(orderCalls[0]).toContain('"plannedPickupAt":{"gte":"2026-11-30T19:00:00.000Z","lt":"2026-12-31T19:00:00.000Z"}');
    expect(orderCalls[1]).toContain('"skip":5');
    expect(orderCalls[1]).toContain('"take":10');
    expect(orderCalls.join(" ")).toContain('"plannedDeliveryAt":{"lt":"2026-11-30T19:00:00.000Z"}');
  });

  it("counts a vehicle or driver as busy only while active and on an open trip", async () => {
    const { db, calls } = recordingDb();
    await createPrismaReportsRepo(db).fleet("company-a");
    const distinct = calls.filter((call) => call.name === "order.findMany").map((call) => text(call.args));
    expect(distinct).toHaveLength(2);
    for (const args of distinct) {
      expect(args).toContain('"status":{"in":["ASSIGNED","LOADING","IN_TRANSIT"]}');
      expect(args).toContain('"isActive":true');
      expect(args).toContain('"distinct"');
    }
  });

  it("does not query anything for an empty list of orders", async () => {
    const { db, calls } = recordingDb();
    const repo = createPrismaReportsRepo(db);
    expect(await repo.tripRevenue("company-a", [])).toEqual({});
    expect(await repo.tripExpenses("company-a", [])).toEqual({});
    expect(calls).toHaveLength(0);
  });
});