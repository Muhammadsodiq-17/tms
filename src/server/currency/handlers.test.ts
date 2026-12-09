import { describe, expect, it } from "vitest";
import { handleListRates, handleRateHistory, handleSetRate } from "./handlers";
import { APP_URL, createCurrencyWorld, NOW, sessionRequest, type CurrencyWorld } from "./testing";

type Body = Record<string, unknown>;

const put = (world: CurrencyWorld, userId: string, body: Body, method = "PUT") =>
  handleSetRate(sessionRequest(userId, "/api/currency/rates", { method, body }), world.deps);
const list = (world: CurrencyWorld, userId: string, query = "") =>
  handleListRates(sessionRequest(userId, `/api/currency/rates${query}`), world.deps);
const historyOf = (world: CurrencyWorld, userId: string, query = "") =>
  handleRateHistory(sessionRequest(userId, `/api/currency/history${query}`), world.deps);

interface RateEntry {
  currency: string;
  rateScaled: string | null;
  rate: string | null;
}

describe("listing rates", () => {
  it("shows every foreign currency of the session company, with and without a rate", async () => {
    const world = createCurrencyWorld();
    await put(world, "owner-a", { currency: "USD", rate: "12650.5" });
    const data = (await (await list(world, "owner-a")).json()) as { baseCurrency: string; rates: RateEntry[] };
    expect(data.baseCurrency).toBe("UZS");
    expect(data.rates.map((entry) => entry.currency)).toEqual(["USD", "EUR", "RUB"]);
    expect(data.rates[0]).toMatchObject({ rateScaled: "12650500000", rate: "12650.50" });
    expect(data.rates[1]).toMatchObject({ rateScaled: null, rate: null });
  });

  it("is open to FINANCE view and closed to others", async () => {
    const world = createCurrencyWorld();
    expect((await list(world, "manager-a")).status).toBe(200);
    expect((await list(world, "accountant-a")).status).toBe(200);
    expect((await list(world, "dispatcher-a")).status).toBe(403);
    expect((await list(world, "driver-a")).status).toBe(403);
    expect((await list(world, "nobody")).status).toBe(401);
  });
});

describe("changing a rate", () => {
  it("needs FINANCE edit, and the OWNER always passes", async () => {
    const world = createCurrencyWorld();
    const body = { currency: "USD", rate: "12650.5" };
    expect((await put(world, "owner-a", body)).status).toBe(200);
    expect((await put(world, "manager-a", { currency: "EUR", rate: "13900" }, "POST")).status).toBe(200);
    expect((await put(world, "accountant-a", { currency: "RUB", rate: "160" })).status).toBe(403);
    expect((await put(world, "dispatcher-a", { currency: "RUB", rate: "160" })).status).toBe(403);
    expect((await put(world, "driver-a", { currency: "RUB", rate: "160" })).status).toBe(403);
    expect((await put(world, "nobody", { currency: "RUB", rate: "160" })).status).toBe(401);
    expect(world.rates.map((row) => row.currency)).toEqual(["USD", "EUR"]);
  });

  it("stores an integer with the money.ts scale", async () => {
    const world = createCurrencyWorld();
    await put(world, "owner-a", { currency: "USD", rate: "12650,5" });
    expect(world.rates).toMatchObject([{ companyId: "company-a", currency: "USD", rateScaled: 12_650_500_000n }]);
  });

  it("refuses the base currency, bad numbers, unknown currencies and a foreign origin", async () => {
    const world = createCurrencyWorld();
    for (const body of [
      { currency: "UZS", rate: "1" },
      { currency: "USD", rate: "abc" },
      { currency: "USD", rate: "0" },
      { currency: "USD", rate: "1000000000.000001" },
      { currency: "GBP", rate: "1" },
      { currency: "USD" },
    ]) {
      expect((await put(world, "owner-a", body)).status, JSON.stringify(body)).toBe(400);
    }
    const foreign = new Request(`${APP_URL}/api/currency/rates`, {
      method: "PUT",
      headers: { cookie: "x", origin: "http://evil.test", "content-type": "application/json" },
      body: JSON.stringify({ currency: "USD", rate: "1" }),
    });
    expect((await handleSetRate(foreign, world.deps)).status).toBeGreaterThanOrEqual(400);
    expect(world.rates).toHaveLength(0);
    expect(world.history).toHaveLength(0);
  });
});

describe("history", () => {
  it("is written on every change with the user and the time, and not for a repeat", async () => {
    const world = createCurrencyWorld();
    const later = new Date(NOW.getTime() + 60 * 60 * 1000);
    await put(world, "owner-a", { currency: "USD", rate: "12650.5", reason: "bank" });
    world.clock.now = later;
    await put(world, "manager-a", { currency: "USD", rate: "12700" });
    const repeat = (await (await put(world, "manager-a", { currency: "USD", rate: "12700" })).json()) as { changed: boolean };
    expect(repeat.changed).toBe(false);

    expect(world.history.map((row) => [row.companyId, row.currency, row.oldRateScaled, row.newRateScaled, row.changedById, row.changedAt.toISOString()])).toEqual([
      ["company-a", "USD", null, 12_650_500_000n, "owner-a", NOW.toISOString()],
      ["company-a", "USD", 12_650_500_000n, 12_700_000_000n, "manager-a", later.toISOString()],
    ]);
    expect(world.history[0].reason).toBe("bank");

    const data = (await (await historyOf(world, "owner-a")).json()) as {
      items: Array<{ oldRate: string | null; newRate: string; changedByName: string | null; changedAt: string }>;
    };
    expect(data.items).toHaveLength(2);
    expect(data.items[0]).toMatchObject({ oldRate: "12650.50", newRate: "12700.00", changedByName: "manager-a", changedAt: later.toISOString() });
    expect(data.items[1]).toMatchObject({ oldRate: null, newRate: "12650.50", changedByName: "owner-a" });
  });

  it("filters by currency and validates the query", async () => {
    const world = createCurrencyWorld();
    await put(world, "owner-a", { currency: "USD", rate: "1" });
    await put(world, "owner-a", { currency: "EUR", rate: "2" });
    const eur = (await (await historyOf(world, "owner-a", "?currency=EUR")).json()) as { items: unknown[] };
    expect(eur.items).toHaveLength(1);
    for (const query of ["?limit=0", "?limit=101", "?currency=GBP", "?before=nonsense"]) {
      expect((await historyOf(world, "owner-a", query)).status, query).toBe(400);
    }
    expect((await historyOf(world, "dispatcher-a")).status).toBe(403);
    expect((await historyOf(world, "nobody")).status).toBe(401);
  });
});

describe("tenant isolation", () => {
  it("company A cannot read company B's rates or history", async () => {
    const world = createCurrencyWorld();
    await put(world, "owner-b", { currency: "UZS", rate: "0.0001", reason: "B-ONLY" });
    await put(world, "owner-b", { currency: "EUR", rate: "1.08" });

    for (const query of ["", "?companyId=company-b"]) {
      const rates = (await (await list(world, "owner-a", query)).json()) as { baseCurrency: string; rates: RateEntry[] };
      expect(rates.baseCurrency).toBe("UZS");
      expect(rates.rates.every((entry) => entry.rate === null)).toBe(true);
      const history = await (await historyOf(world, "owner-a", query)).text();
      expect(history).toBe(JSON.stringify({ items: [] }));
      expect(history).not.toContain("B-ONLY");
    }
    const mine = (await (await list(world, "owner-b")).json()) as { baseCurrency: string; rates: RateEntry[] };
    expect(mine.baseCurrency).toBe("USD");
    expect(mine.rates.map((entry) => entry.currency)).toEqual(["UZS", "EUR", "RUB"]);
  });

  it("company A cannot write company B's rates, whatever the body names", async () => {
    const world = createCurrencyWorld();
    await put(world, "owner-b", { currency: "EUR", rate: "1.08" });
    const before = JSON.stringify(world.rates, (_key, value) => (typeof value === "bigint" ? value.toString() : value));

    const response = await put(world, "owner-a", { currency: "EUR", rate: "999", companyId: "company-b" });
    expect(response.status).toBe(200);
    expect(world.rates.filter((row) => row.companyId === "company-b")).toMatchObject([{ currency: "EUR", rateScaled: 1_080_000n }]);
    expect(world.rates.filter((row) => row.companyId === "company-a")).toMatchObject([{ currency: "EUR", rateScaled: 999_000_000n }]);
    expect(world.history.filter((row) => row.companyId === "company-b")).toHaveLength(1);
    expect(before).toContain('"company-b"');

    // A's UZS is the base of company A, so it has no rate there; B's UZS is a foreign currency of B.
    expect((await put(world, "owner-a", { currency: "UZS", rate: "1", companyId: "company-b" })).status).toBe(400);
    expect((await put(world, "owner-b", { currency: "USD", rate: "1" })).status).toBe(400);
  });

  it("a manager of company B has no access to A's data through permissions of A", async () => {
    const world = createCurrencyWorld();
    await put(world, "owner-a", { currency: "USD", rate: "12650.5" });
    const text = await (await list(world, "manager-b")).text();
    expect(text).not.toContain("12650");
    expect(world.grants.has("company-b|MANAGER|FINANCE|EDIT")).toBe(true);
  });
});