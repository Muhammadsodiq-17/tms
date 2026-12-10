import { describe, expect, it } from "vitest";
import { loadTripProfit } from "./trip-profit";
import { createReportsWorld, setUsdRate, setViewCurrency, type ReportsWorld } from "./testing";

const run = (world: ReportsWorld, companyId: string, userId: string, over: Partial<Parameters<typeof loadTripProfit>[1]> = {}) =>
  loadTripProfit(world.deps, { companyId, userId, kind: "month", anchor: null, limit: 50, offset: 0, ...over });

describe("trip profit", () => {
  it("shows revenue from the order's invoice items minus its expenses, per currency", async () => {
    const world = createReportsWorld();
    const result = await run(world, "company-a", "owner-a");
    expect(result.total).toBe(5);
    expect(result.items.map((item) => item.orderId)).toEqual(["o4", "o6", "o1", "o3", "o2"]);
    const line = (id: string) => result.items.find((item) => item.orderId === id);

    // Draft and void invoice items do not count; the 50_000_000 item without an order belongs to no trip.
    expect(line("o1")?.lines).toEqual([{ currency: "USD", revenueMinor: 100_000n, expensesMinor: 10_000n, profitMinor: 90_000n }]);
    expect(line("o2")?.lines).toEqual([{ currency: "UZS", revenueMinor: 150_000_000n, expensesMinor: 50_000_000n, profitMinor: 100_000_000n }]);
    // o3's invoice was issued in November: items count whatever the issue date.
    expect(line("o3")?.lines).toEqual([{ currency: "USD", revenueMinor: 50_000n, expensesMinor: 0n, profitMinor: 50_000n }]);
    expect(line("o4")?.lines).toEqual([]);
    expect(line("o1")?.clientName).toBe("Client One");
    expect(result.items.every((item) => item.converted === null)).toBe(true);
  });

  it("pages the list and leaves cancelled orders out", async () => {
    const world = createReportsWorld();
    const page = await run(world, "company-a", "owner-a", { limit: 2, offset: 1 });
    expect(page.items.map((item) => item.orderId)).toEqual(["o6", "o1"]);
    expect(page).toMatchObject({ total: 5, limit: 2, offset: 1 });
    expect((await run(world, "company-a", "owner-a")).items.some((item) => item.orderId === "o5")).toBe(false);
  });

  it("converts revenue and expenses once and subtracts, when a view currency is picked", async () => {
    const world = createReportsWorld();
    setUsdRate(world, "company-a", 12_000_000_000n);
    setViewCurrency(world, "owner-a", "UZS");
    const before = world.snapshot();
    const result = await run(world, "company-a", "owner-a");
    const o1 = result.items.find((item) => item.orderId === "o1");
    expect(result.viewCurrency).toBe("UZS");
    expect(o1?.converted).toEqual({
      currency: "UZS",
      revenueMinor: 1_200_000_000n,
      expensesMinor: 120_000_000n,
      profitMinor: 1_080_000_000n,
      missing: [],
    });
    expect(o1?.lines).toHaveLength(1);
    expect(world.snapshot()).toBe(before);
  });

  it("never shows another company's orders", async () => {
    const world = createReportsWorld();
    const result = await run(world, "company-b", "owner-b", { anchor: { year: 2026, month: 12 } });
    expect(result.items.map((item) => item.orderId)).toEqual(["ob1"]);
    expect(JSON.stringify(result, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).not.toContain("TMS-o");
  });

  it("is empty for a company without orders", async () => {
    const result = await run(createReportsWorld(), "company-c", "owner-c");
    expect(result).toMatchObject({ total: 0, items: [] });
  });
});