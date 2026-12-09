import { CURRENCIES, MoneyError, parseRate, type CurrencyCode } from "@/lib/money";
import { ApiError } from "@/server/http";
import type { CurrencyDeps, HistoryQuery, HistoryRecord, RateRecord, SetRateResult } from "./ports";

/*
 * Rates are stored as integers: base-currency units per 1 unit of the foreign currency, times
 * RATE_SCALE (1_000_000, src/lib/money.ts). Example: 1 USD = 12,650.50 UZS is 12_650_500_000.
 * The cap keeps the value far below the database's int64 limit.
 */
export const MAX_RATE_SCALED = 10n ** 15n; // 1,000,000,000 base units per 1 foreign unit

export function foreignCurrencies(base: CurrencyCode): CurrencyCode[] {
  return CURRENCIES.filter((currency) => currency !== base);
}

export function parseRateInput(input: string, currency: CurrencyCode, base: CurrencyCode): bigint {
  if (currency === base) throw new ApiError(400, "BASE_CURRENCY_HAS_NO_RATE");
  let rateScaled: bigint;
  try {
    rateScaled = parseRate(input);
  } catch (error) {
    if (error instanceof MoneyError) throw new ApiError(400, "INVALID_RATE");
    throw error;
  }
  if (rateScaled > MAX_RATE_SCALED) throw new ApiError(400, "INVALID_RATE");
  return rateScaled;
}

export interface RatesOverview {
  baseCurrency: CurrencyCode;
  rates: Array<{ currency: CurrencyCode; rate: RateRecord | null }>;
}

type RatesDeps = Pick<CurrencyDeps, "repo" | "now">;

async function requireBase(deps: RatesDeps, companyId: string): Promise<CurrencyCode> {
  const base = await deps.repo.baseCurrency(companyId);
  if (base === null) throw new ApiError(404, "NOT_FOUND");
  return base;
}

/** One entry per foreign currency, with or without a stored rate. */
export async function listRates(deps: RatesDeps, companyId: string): Promise<RatesOverview> {
  const base = await requireBase(deps, companyId);
  const stored = new Map((await deps.repo.listRates(companyId)).map((row) => [row.currency, row] as const));
  return {
    baseCurrency: base,
    rates: foreignCurrencies(base).map((currency) => ({ currency, rate: stored.get(currency) ?? null })),
  };
}

export async function setRate(
  deps: RatesDeps,
  actor: { companyId: string; userId: string },
  input: { currency: CurrencyCode; rate: string; reason: string | null },
): Promise<SetRateResult> {
  const base = await requireBase(deps, actor.companyId);
  const rateScaled = parseRateInput(input.rate, input.currency, base);
  return deps.repo.setRate(actor.companyId, {
    currency: input.currency,
    rateScaled,
    reason: input.reason,
    userId: actor.userId,
    now: deps.now(),
  });
}

export function listHistory(deps: RatesDeps, companyId: string, query: HistoryQuery): Promise<HistoryRecord[]> {
  return deps.repo.history(companyId, query);
}