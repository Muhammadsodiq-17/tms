import { describe, expect, it, vi } from "vitest";
import type { MoneyTotal } from "./view";
import { handleUpdatePreferences } from "@/server/me/handlers";
import type { AppDeps } from "@/server/ports";
import { createCurrencyWorld, APP_URL, sessionRequest } from "./testing";
import { convertForView, convertTotalsForUser, parseStoredViewCurrency, rateTableOf, resolveViewCurrency, viewPrefsKey } from "./view";

const rates = Object.freeze({ USD: 12_650_500_000n, EUR: 13_900_000_000n }); // 1 USD = 12,650.50 UZS

describe("conversion rounding", () => {
  it("converts 100.00 USD into UZS and back without drift on whole values", () => {
    expect(convertForView([{ currency: "USD", amountMinor: 10_000n }], "UZS", "UZS", rates).amountMinor).toBe(126_505_000n);
    expect(convertForView([{ currency: "UZS", amountMinor: 126_505_000n }], "USD", "UZS", rates).amountMinor).toBe(10_000n);
  });

  it("rounds a half minor unit away from zero, for both signs", () => {
    expect(convertForView([{ currency: "USD", amountMinor: 1n }], "UZS", "UZS", rates).amountMinor).toBe(12_651n);
    expect(convertForView([{ currency: "USD", amountMinor: -1n }], "UZS", "UZS", rates).amountMinor).toBe(-12_651n);
    expect(convertForView([{ currency: "USD", amountMinor: 0n }], "UZS", "UZS", rates).amountMinor).toBe(0n);
  });

  it("stays exact beyond 2^53", () => {
    const amount = 9_007_199_254_740_993n; // 2^53 + 1, not representable as a Number
    expect(BigInt(Number(amount))).not.toBe(amount);
    // amount * 12650.5 = 113_945_574_172_100_931_946.5, rounded half away from zero
    expect(convertForView([{ currency: "USD", amountMinor: amount }], "UZS", "UZS", rates).amountMinor).toBe(
      113_945_574_172_100_931_947n,
    );
    // amount * 0.5 = 4_503_599_627_370_496.5; floating point would give ...496
    expect(convertForView([{ currency: "USD", amountMinor: amount }], "UZS", "UZS", { USD: 500_000n }).amountMinor).toBe(
      4_503_599_627_370_497n,
    );
    expect(convertForView([{ currency: "USD", amountMinor: 10n ** 20n }], "UZS", "UZS", { USD: 2_000_000n }).amountMinor).toBe(
      2n * 10n ** 20n,
    );
  });

  it("converts between two foreign currencies through the base with one rounding step", () => {
    expect(convertForView([{ currency: "USD", amountMinor: 10_000n }], "EUR", "UZS", rates).amountMinor).toBe(9_101n);
    expect(convertForView([{ currency: "USD", amountMinor: -10_000n }], "EUR", "UZS", rates).amountMinor).toBe(-9_101n);
  });

  it("sums each currency, converts each sum once and adds the results", () => {
    const totals: MoneyTotal[] = [
      { currency: "USD", amountMinor: 10_000n },
      { currency: "UZS", amountMinor: 126_505_000n },
      { currency: "USD", amountMinor: 5n },
    ];
    // 10_005 * 12650.5 = 126_568_252.5 -> 126_568_253, plus 126_505_000
    expect(convertForView(totals, "UZS", "UZS", rates)).toMatchObject({
      currency: "UZS",
      amountMinor: 253_073_253n,
      missing: [],
      complete: true,
    });
  });

  it("needs no rates when everything is already in the view currency", () => {
    const totals: MoneyTotal[] = [
      { currency: "USD", amountMinor: 100n },
      { currency: "USD", amountMinor: 250n },
    ];
    expect(convertForView(totals, "USD", "UZS", {})).toMatchObject({ amountMinor: 350n, complete: true });
  });

  it("leaves out currencies without a rate and reports them", () => {
    const totals: MoneyTotal[] = [
      { currency: "USD", amountMinor: 10_000n },
      { currency: "RUB", amountMinor: 500n },
    ];
    expect(convertForView(totals, "UZS", "UZS", rates)).toMatchObject({ amountMinor: 126_505_000n, missing: ["RUB"], complete: false });
    // No rate for the view currency itself: nothing foreign can be shown.
    expect(convertForView([{ currency: "USD", amountMinor: 10_000n }], "RUB", "UZS", rates)).toMatchObject({
      amountMinor: 0n,
      missing: ["RUB"],
      complete: false,
    });
  });
});

describe("the view never mutates stored data", () => {
  it("does not modify its inputs", () => {
    const totals: readonly MoneyTotal[] = Object.freeze([
      Object.freeze({ currency: "USD" as const, amountMinor: 10_000n }),
      Object.freeze({ currency: "EUR" as const, amountMinor: 7n }),
    ]);
    const snapshot = totals.map((item) => ({ ...item }));
    const first = convertForView(totals, "UZS", "UZS", rates);
    const second = convertForView(totals, "UZS", "UZS", rates);
    expect(first).toEqual(second);
    expect(totals).toEqual(snapshot);
    expect(rates).toEqual({ USD: 12_650_500_000n, EUR: 13_900_000_000n });
  });

  it("only reads the preference and the rates", async () => {
    const world = createCurrencyWorld();
    await world.deps.repo.setRate("company-a", { currency: "USD", rateScaled: 12_650_500_000n, reason: null, userId: "owner-a", now: world.clock.now });
    world.prefs.set(viewPrefsKey("owner-a"), JSON.stringify({ currencyView: "USD" }));
    const get = vi.fn(world.deps.kv.get);
    const deps = { repo: world.deps.repo, kv: { get } };
    const ratesBefore = JSON.stringify(await world.deps.repo.listRates("company-a"), (_k, v) => (typeof v === "bigint" ? v.toString() : v));
    const prefsBefore = [...world.prefs.entries()];
    const historyBefore = world.history.length;

    const result = await convertTotalsForUser(deps, { id: "owner-a", companyId: "company-a" }, [{ currency: "UZS", amountMinor: 126_505_000n }]);

    expect(result).toMatchObject({ currency: "USD", amountMinor: 10_000n, complete: true });
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith("prefs:user:owner-a");
    expect(JSON.stringify(await world.deps.repo.listRates("company-a"), (_k, v) => (typeof v === "bigint" ? v.toString() : v))).toBe(ratesBefore);
    expect([...world.prefs.entries()]).toEqual(prefsBefore);
    expect(world.history).toHaveLength(historyBefore);
  });

  it("uses only the session company's rates", async () => {
    const world = createCurrencyWorld();
    await world.deps.repo.setRate("company-b", { currency: "UZS", rateScaled: 100n, reason: null, userId: "owner-b", now: world.clock.now });
    const result = await convertTotalsForUser(world.deps, { id: "owner-a", companyId: "company-a" }, [{ currency: "USD", amountMinor: 100n }]);
    // Company A has no USD rate; company B's rows must not leak in.
    expect(result).toMatchObject({ currency: "UZS", amountMinor: 0n, missing: ["USD"] });
  });
});

describe("view currency preference", () => {
  it("falls back to the company base currency", async () => {
    const world = createCurrencyWorld();
    expect(await resolveViewCurrency(world.deps.kv, "owner-a", "UZS")).toBe("UZS");
  });

  it("reads the stored currency and ignores broken values", () => {
    expect(parseStoredViewCurrency(JSON.stringify({ theme: "dark", currencyView: "EUR" }))).toBe("EUR");
    expect(parseStoredViewCurrency(JSON.stringify({ currencyView: "GBP" }))).toBeNull();
    expect(parseStoredViewCurrency(JSON.stringify({ theme: "dark" }))).toBeNull();
    expect(parseStoredViewCurrency("not json")).toBeNull();
    expect(parseStoredViewCurrency(null)).toBeNull();
  });

  it("uses the same key the preferences endpoint writes", async () => {
    expect(viewPrefsKey("u1")).toBe("prefs:user:u1");
    const world = createCurrencyWorld();
    const store = new Map<string, string>();
    const kv = {
      get: async (key: string) => store.get(key) ?? null,
      set: async (key: string, value: string) => void store.set(key, value),
      del: async (key: string) => void store.delete(key),
      incr: async () => 1,
    };
    const appDeps = {
      kv,
      appUrl: APP_URL,
      sessions: world.deps.sessions,
      users: { findById: world.deps.users.findById, setLocale: async () => {} },
      companies: { findById: async (id: string) => ({ id, name: id, baseCurrency: "UZS" }) },
    } as unknown as AppDeps;

    const response = await handleUpdatePreferences(
      sessionRequest("owner-a", "/api/me/preferences", { method: "PATCH", body: { currencyView: "USD" } }),
      appDeps,
    );
    expect(response.status).toBe(200);
    expect(await resolveViewCurrency(kv, "owner-a", "UZS")).toBe("USD");
    expect(await resolveViewCurrency(kv, "manager-a", "UZS")).toBe("UZS");
  });
});

describe("rate table", () => {
  it("builds a table without the base currency", () => {
    const table = rateTableOf(
      [
        { currency: "USD", rateScaled: 5n },
        { currency: "UZS", rateScaled: 9n },
      ],
      "UZS",
    );
    expect(table).toEqual({ USD: 5n });
  });
});