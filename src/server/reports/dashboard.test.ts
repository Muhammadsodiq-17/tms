import { describe, expect, it } from "vitest";
import {
  buildChecklist,
  buildFinance,
  loadDashboard,
  marginBps,
  type Dashboard,
  type Finance,
  type FinanceRaw,
} from "./dashboard";
import { createReportsWorld, setUsdRate, setViewCurrency, type ReportsWorld } from "./testing";

const run = (world: ReportsWorld, companyId: string, userId: string, over: Partial<Parameters<typeof loadDashboard>[1]> = {}) =>
  loadDashboard(world.deps, { companyId, userId, canFinance: true, kind: "month", anchor: null, ...over });

const financeOf = (dashboard: Dashboard): Finance => {
  if (dashboard.finance === null) throw new Error("finance is missing");
  return dashboard.finance;
};
const blockOf = (finance: Finance, currency: string) => finance.blocks.find((block) => block.currency === currency);

describe("finance per currency", () => {
  it("aggregates revenue, expenses, net, margin, payments and the breakdown without mixing currencies", async () => {
    const world = createReportsWorld();
    const finance = financeOf(await run(world, "company-a", "owner-a"));
    expect(finance).toMatchObject({ mode: "per-currency", viewCurrency: null, hasData: true, missing: [] });
    expect(finance.blocks.map((block) => block.currency)).toEqual(["UZS", "USD"]);

    expect(blockOf(finance, "UZS")).toMatchObject({
      revenueMinor: 201_000_000n,
      expensesMinor: 50_000_000n,
      netMinor: 151_000_000n,
      marginBps: 7512,
      receivedMinor: 200_000_000n,
      pendingMinor: 1_000_000n,
      expenseBreakdown: [
        { category: "TOLL", amountMinor: 30_000_000n },
        { category: "FUEL", amountMinor: 20_000_000n },
      ],
    });
    expect(blockOf(finance, "USD")).toMatchObject({
      revenueMinor: 100_000n,
      expensesMinor: 10_000n,
      netMinor: 90_000n,
      marginBps: 9000,
      receivedMinor: 40_000n,
      pendingMinor: 122_000n,
      expenseBreakdown: [{ category: "FUEL", amountMinor: 10_000n }],
    });
  });

  it("excludes drafts, voided invoices and voided payments", async () => {
    const world = createReportsWorld();
    const finance = financeOf(await run(world, "company-a", "owner-a"));
    // i3 (draft, 999_999) and i4 (void, 888_000) are not revenue; the voided 5_000 payment is not received.
    expect(blockOf(finance, "USD")?.revenueMinor).toBe(100_000n);
    expect(blockOf(finance, "UZS")?.revenueMinor).toBe(201_000_000n);
    expect(blockOf(finance, "USD")?.receivedMinor).toBe(40_000n);
  });

  it("lists the last six months, oldest first, with revenue and profit per month", async () => {
    const world = createReportsWorld();
    const finance = financeOf(await run(world, "company-a", "owner-a"));
    const uzs = blockOf(finance, "UZS");
    const usd = blockOf(finance, "USD");
    expect(uzs?.monthly.map((month) => month.month)).toEqual(["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
    expect(uzs?.monthly[4]).toEqual({ month: "2026-11", revenueMinor: 0n, profitMinor: -5_000_000n });
    expect(uzs?.monthly[5]).toEqual({ month: "2026-12", revenueMinor: 201_000_000n, profitMinor: 151_000_000n });
    expect(usd?.monthly[4]).toEqual({ month: "2026-11", revenueMinor: 50_000n, profitMinor: 50_000n });
  });
});

describe("period boundaries in the company timezone", () => {
  it("puts an invoice issued at local midnight into the new month, not the old one", async () => {
    const world = createReportsWorld();
    // i6 is issued at 2026-11-30T19:00:00Z, which is 00:00 on 1 December in Tashkent.
    const december = blockOf(financeOf(await run(world, "company-a", "owner-a")), "UZS");
    expect(december?.revenueMinor).toBe(201_000_000n);
    const november = blockOf(financeOf(await run(world, "company-a", "owner-a", { anchor: { year: 2026, month: 11 } })), "UZS");
    expect(november).toMatchObject({ revenueMinor: 0n, expensesMinor: 5_000_000n });
    // i5 at 18:59:59Z is the last second of November locally.
    expect(blockOf(financeOf(await run(world, "company-a", "owner-a", { anchor: { year: 2026, month: 11 } })), "USD")?.revenueMinor).toBe(50_000n);
  });

  it("treats the end of the period as exclusive", async () => {
    const world = createReportsWorld();
    // i7 and the 3_000_000 expense sit exactly at 2026-12-31T19:00:00Z: January locally.
    const december = financeOf(await run(world, "company-a", "owner-a"));
    expect(blockOf(december, "UZS")?.expensesMinor).toBe(50_000_000n);
    const january = financeOf(await run(world, "company-a", "owner-a", { anchor: { year: 2027, month: 1 } }));
    expect(blockOf(january, "UZS")).toMatchObject({ revenueMinor: 7_000_000n, expensesMinor: 3_000_000n });
  });

  it("builds quarters from local boundaries", async () => {
    const world = createReportsWorld();
    const finance = financeOf(await run(world, "company-a", "owner-a", { kind: "quarter" }));
    expect(blockOf(finance, "USD")?.revenueMinor).toBe(150_000n);
    expect(blockOf(finance, "UZS")).toMatchObject({ revenueMinor: 201_000_000n, expensesMinor: 55_000_000n });
  });

  it("uses each company's own timezone", async () => {
    const world = createReportsWorld();
    // ib2 is issued at 2026-12-01T03:00Z: November in New York (22:00 on 30 November), December in UTC.
    expect(blockOf(financeOf(await run(world, "company-b", "owner-b")), "USD")?.revenueMinor).toBe(777_777n);
    expect(blockOf(financeOf(await run(world, "company-b", "owner-b", { anchor: { year: 2026, month: 11 } })), "USD")?.revenueMinor).toBe(111_111n);
  });

  it("buckets weekly trips by local Monday-to-Sunday weeks", async () => {
    const world = createReportsWorld();
    const dashboard = await run(world, "company-a", "owner-a");
    expect(dashboard.tripsPerWeek.map((week) => week.weekStart)).toEqual([
      "2026-10-19",
      "2026-10-26",
      "2026-11-02",
      "2026-11-09",
      "2026-11-16",
      "2026-11-23",
      "2026-11-30",
      "2026-12-07",
    ]);
    // o6 starts at 2026-12-06T19:30Z, which is Monday 00:30 in Tashkent; the cancelled o5 is not counted.
    expect(dashboard.tripsPerWeek.map((week) => week.count)).toEqual([0, 0, 0, 0, 0, 0, 3, 2]);
  });
});

describe("operational numbers", () => {
  it("counts trips, due today, overdue and free vehicles and drivers", async () => {
    const world = createReportsWorld();
    const dashboard = await run(world, "company-a", "owner-a");
    expect(dashboard.kpis).toEqual({
      activeTrips: 2,
      dueToday: 1,
      overdue: 1,
      vehicles: { free: 1, total: 3 },
      drivers: { free: 1, total: 3 },
    });
    expect(dashboard.ordersByStatus).toEqual([
      { status: "NEW", count: 1 },
      { status: "ASSIGNED", count: 1 },
      { status: "LOADING", count: 1 },
      { status: "IN_TRANSIT", count: 1 },
      { status: "DELIVERED", count: 1 },
      { status: "INVOICED", count: 0 },
      { status: "PAID", count: 0 },
      { status: "CANCELLED", count: 1 },
    ]);
  });

  it("derives the checklist from real counts", () => {
    expect(buildChecklist({ vehicles: 1, drivers: 0, clients: 2, orders: 0 })).toEqual({
      complete: false,
      items: [
        { key: "vehicle", count: 1, done: true },
        { key: "driver", count: 0, done: false },
        { key: "client", count: 2, done: true },
        { key: "order", count: 0, done: false },
      ],
    });
    expect(buildChecklist({ vehicles: 1, drivers: 1, clients: 1, orders: 1 }).complete).toBe(true);
  });
});

describe("view currency", () => {
  it("converts everything once into the chosen currency", async () => {
    const world = createReportsWorld();
    setUsdRate(world, "company-a", 12_000_000_000n); // 1 USD = 12,000 UZS
    setViewCurrency(world, "owner-a", "UZS");
    const finance = financeOf(await run(world, "company-a", "owner-a"));
    expect(finance).toMatchObject({ mode: "converted", viewCurrency: "UZS", hasData: true, missing: [] });
    expect(finance.blocks).toHaveLength(1);
    expect(finance.blocks[0]).toMatchObject({
      currency: "UZS",
      revenueMinor: 1_401_000_000n,
      expensesMinor: 170_000_000n,
      netMinor: 1_231_000_000n,
      marginBps: 8787,
      receivedMinor: 680_000_000n,
      pendingMinor: 1_465_000_000n,
      expenseBreakdown: [
        { category: "FUEL", amountMinor: 140_000_000n },
        { category: "TOLL", amountMinor: 30_000_000n },
      ],
    });
    expect(finance.blocks[0].monthly[4]).toEqual({ month: "2026-11", revenueMinor: 600_000_000n, profitMinor: 595_000_000n });
    expect(finance.blocks[0].monthly[5]).toEqual({ month: "2026-12", revenueMinor: 1_401_000_000n, profitMinor: 1_231_000_000n });
  });

  it("never changes stored data, rates or the preference", async () => {
    const world = createReportsWorld();
    setUsdRate(world, "company-a", 12_000_000_000n);
    setViewCurrency(world, "owner-a", "UZS");
    const before = world.snapshot();
    const first = await run(world, "company-a", "owner-a");
    const second = await run(world, "company-a", "owner-a");
    expect(world.snapshot()).toBe(before);
    expect(JSON.stringify(first, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).toBe(
      JSON.stringify(second, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
    );
    // A different user without a preference still sees separate currencies.
    expect(financeOf(await run(world, "company-a", "manager-a")).mode).toBe("per-currency");
  });

  it("reports currencies it cannot convert instead of guessing", async () => {
    const world = createReportsWorld();
    setUsdRate(world, "company-a", 12_000_000_000n);
    setViewCurrency(world, "owner-a", "EUR"); // no EUR rate stored
    const finance = financeOf(await run(world, "company-a", "owner-a"));
    expect(finance).toMatchObject({ mode: "converted", viewCurrency: "EUR", missing: ["EUR"] });
    expect(finance.blocks[0]).toMatchObject({ currency: "EUR", revenueMinor: 0n, marginBps: null });
  });

  it("uses only the session company's rates", async () => {
    const world = createReportsWorld();
    setUsdRate(world, "company-b", 12_000_000_000n);
    setViewCurrency(world, "owner-a", "UZS");
    const finance = financeOf(await run(world, "company-a", "owner-a"));
    expect(finance.missing).toEqual(["USD"]);
    expect(finance.blocks[0].revenueMinor).toBe(201_000_000n);
  });
});

describe("empty data and permissions", () => {
  it("returns zeros everywhere for a company without data", async () => {
    const world = createReportsWorld();
    const dashboard = await run(world, "company-c", "owner-c");
    expect(dashboard.kpis).toEqual({
      activeTrips: 0,
      dueToday: 0,
      overdue: 0,
      vehicles: { free: 0, total: 0 },
      drivers: { free: 0, total: 0 },
    });
    expect(dashboard.ordersByStatus).toHaveLength(8);
    expect(dashboard.ordersByStatus.every((entry) => entry.count === 0)).toBe(true);
    expect(dashboard.tripsPerWeek).toHaveLength(8);
    expect(dashboard.tripsPerWeek.every((week) => week.count === 0)).toBe(true);
    expect(dashboard.checklist.complete).toBe(false);
    expect(dashboard.checklist.items.every((item) => !item.done && item.count === 0)).toBe(true);
    const finance = financeOf(dashboard);
    expect(finance.hasData).toBe(false);
    expect(finance.blocks).toHaveLength(1);
    expect(finance.blocks[0]).toEqual({
      currency: "UZS",
      revenueMinor: 0n,
      expensesMinor: 0n,
      netMinor: 0n,
      marginBps: null,
      receivedMinor: 0n,
      pendingMinor: 0n,
      monthly: expect.arrayContaining([{ month: "2026-12", revenueMinor: 0n, profitMinor: 0n }]),
      expenseBreakdown: [],
    });
  });

  it("leaves the finance block out without FINANCE view", async () => {
    const world = createReportsWorld();
    expect((await run(world, "company-a", "dispatcher-a", { canFinance: false })).finance).toBeNull();
  });

  it("rejects an unknown company", async () => {
    const world = createReportsWorld();
    await expect(run(world, "company-zzz", "owner-a")).rejects.toMatchObject({ status: 404 });
  });
});

describe("margin and pure finance", () => {
  it("rounds half away from zero and needs revenue", () => {
    expect(marginBps(1n, 3n)).toBe(3333);
    expect(marginBps(2n, 3n)).toBe(6667);
    expect(marginBps(-1n, 3n)).toBe(-3333);
    expect(marginBps(-5n, 10n)).toBe(-5000);
    expect(marginBps(5n, 0n)).toBeNull();
  });

  it("does not modify its input", () => {
    const raw: FinanceRaw = Object.freeze({
      revenue: Object.freeze({ USD: 100n }),
      expenses: Object.freeze({}),
      received: Object.freeze({}),
      pending: Object.freeze({}),
      months: Object.freeze([]) as unknown as FinanceRaw["months"],
      categories: Object.freeze([]) as unknown as FinanceRaw["categories"],
    });
    const finance = buildFinance(raw, "UZS", "UZS", { USD: 2_000_000n });
    expect(finance.blocks[0].revenueMinor).toBe(200n);
    expect(raw.revenue).toEqual({ USD: 100n });
  });
});