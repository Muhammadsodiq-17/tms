import { z } from "zod";
import { CURRENCIES, convertBetween, isCurrencyCode, type CurrencyCode, type RateTable } from "@/lib/money";
import type { KeyValueStore } from "@/server/kv";
import { ApiError } from "@/server/http";
import type { CurrencyDeps, RateRecord } from "./ports";

/*
 * Display conversion only. Nothing here writes: stored amounts, stored rates and the user's
 * preference are read, never changed. The preference is owned by /api/me/preferences, which keeps it
 * in Redis under this key as JSON with a "currencyView" field; the contract test in view.test.ts
 * runs the real handler against this reader so the two cannot drift apart.
 */
export const viewPrefsKey = (userId: string): string => `prefs:user:${userId}`;

const storedSchema = z.object({ currencyView: z.string().optional() });

export function parseStoredViewCurrency(raw: string | null): CurrencyCode | null {
  if (raw === null) return null;
  try {
    const parsed = storedSchema.safeParse(JSON.parse(raw));
    const value = parsed.success ? parsed.data.currencyView : undefined;
    return value !== undefined && isCurrencyCode(value) ? value : null;
  } catch {
    return null;
  }
}

/** The user's chosen view currency, or the company base currency when none is stored. */
export async function resolveViewCurrency(
  kv: Pick<KeyValueStore, "get">,
  userId: string,
  base: CurrencyCode,
): Promise<CurrencyCode> {
  return parseStoredViewCurrency(await kv.get(viewPrefsKey(userId))) ?? base;
}

export function rateTableOf(rows: readonly Pick<RateRecord, "currency" | "rateScaled">[], base: CurrencyCode): RateTable {
  const table: Partial<Record<CurrencyCode, bigint>> = {};
  for (const row of rows) {
    if (row.currency !== base) table[row.currency] = row.rateScaled;
  }
  return table;
}

export interface MoneyTotal {
  currency: CurrencyCode;
  amountMinor: bigint;
}

export interface ViewTotal {
  currency: CurrencyCode;
  amountMinor: bigint;
  /** Currencies that could not be converted for lack of a stored rate; their amounts are not in the total. */
  missing: CurrencyCode[];
  complete: boolean;
}

/**
 * Sums each currency, converts each sum once into the view currency (rounding half away from zero,
 * exact bigint math), and adds the results. Inputs are never modified.
 */
export function convertForView(
  totals: readonly MoneyTotal[],
  view: CurrencyCode,
  base: CurrencyCode,
  rates: RateTable,
): ViewTotal {
  const sums = new Map<CurrencyCode, bigint>();
  for (const total of totals) sums.set(total.currency, (sums.get(total.currency) ?? 0n) + total.amountMinor);

  const hasRate = (currency: CurrencyCode): boolean => currency === base || rates[currency] !== undefined;
  const missing = new Set<CurrencyCode>();
  let sum = 0n;
  for (const [currency, amountMinor] of sums) {
    if (currency === view) {
      sum += amountMinor;
      continue;
    }
    const absent = [currency, view].filter((candidate) => !hasRate(candidate));
    if (absent.length > 0) {
      for (const candidate of absent) missing.add(candidate);
      continue;
    }
    sum += convertBetween(amountMinor, currency, view, base, rates);
  }
  const missingList = CURRENCIES.filter((currency) => missing.has(currency));
  return { currency: view, amountMinor: sum, missing: missingList, complete: missingList.length === 0 };
}

/** Reads the user's view currency and the company's rates, then converts. Read-only. */
export async function convertTotalsForUser(
  deps: Pick<CurrencyDeps, "repo" | "kv">,
  user: { id: string; companyId: string },
  totals: readonly MoneyTotal[],
): Promise<ViewTotal> {
  const base = await deps.repo.baseCurrency(user.companyId);
  if (base === null) throw new ApiError(404, "NOT_FOUND");
  const [view, rows] = await Promise.all([
    resolveViewCurrency(deps.kv, user.id, base),
    deps.repo.listRates(user.companyId),
  ]);
  return convertForView(totals, view, base, rateTableOf(rows, base));
}