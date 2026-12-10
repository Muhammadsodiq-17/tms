import { describe, expect, it } from "vitest";
import { loadAnalytics, onTimeStats } from "./analytics";
import { createReportsWorld } from "./testing";

const at = (iso: string) => new Date(iso);

describe("extended analytics", () => {
  it("ranks clients per currency, routes by trips and measures on-time delivery", async () => {
    const world = createReportsWorld();
    const result = await loadAnalytics(world.deps, { companyId: "company-a", canFinance: true, kind: "month", anchor: null });
    expect(result.topClients).toEqual([
      {
        currency: "UZS",
        clients: [
          { clientId: "c1", name: "Client One", revenueMinor: 200_000_000n },
          { clientId: "c2", name: "Client Two", revenueMinor: 1_000_000n },
        ],
      },
      { currency: "USD", clients: [{ clientId: "c1", name: "Client One", revenueMinor: 100_000n }] },
    ]);
    expect(result.topRoutes).toEqual([
      { originCity: "Toshkent", destinationCity: "Samarqand", count: 3 },
      { originCity: "Samarqand", destinationCity: "Toshkent", count: 1 },
      { originCity: "Toshkent", destinationCity: "Buxoro", count: 1 },
    ]);
    expect(result.onTime).toEqual({ delivered: 1, onTime: 1, rateBps: 10_000, truncated: false });
  });

  it("leaves the revenue by client out without FINANCE view", async () => {
    const world = createReportsWorld();
    const result = await loadAnalytics(world.deps, { companyId: "company-a", canFinance: false, kind: "month", anchor: null });
    expect(result.topClients).toBeNull();
    expect(result.topRoutes.length).toBeGreaterThan(0);
  });

  it("returns empty lists and a null rate for a company without data", async () => {
    const world = createReportsWorld();
    const result = await loadAnalytics(world.deps, { companyId: "company-c", canFinance: true, kind: "month", anchor: null });
    expect(result).toMatchObject({ topClients: [], topRoutes: [], onTime: { delivered: 0, onTime: 0, rateBps: null } });
  });

  it("never mixes in another company's data", async () => {
    const world = createReportsWorld();
    const result = await loadAnalytics(world.deps, { companyId: "company-b", canFinance: true, kind: "month", anchor: null });
    expect(JSON.stringify(result, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).not.toContain("Client One");
  });
});

describe("on-time rate", () => {
  it("counts a delivery at the planned time as on time and a later one as late", () => {
    const rows = [
      { plannedDeliveryAt: at("2026-12-04T10:00:00Z"), actualDeliveryAt: at("2026-12-04T10:00:00Z") },
      { plannedDeliveryAt: at("2026-12-05T10:00:00Z"), actualDeliveryAt: at("2026-12-05T10:00:01Z") },
      { plannedDeliveryAt: at("2026-12-06T10:00:00Z"), actualDeliveryAt: at("2026-12-06T08:00:00Z") },
    ];
    expect(onTimeStats(rows, false)).toEqual({ delivered: 3, onTime: 2, rateBps: 6667, truncated: false });
    expect(onTimeStats(rows, true).truncated).toBe(true);
    expect(onTimeStats([], false).rateBps).toBeNull();
  });
});