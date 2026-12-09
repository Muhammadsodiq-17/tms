import type { CurrencyCode } from "@/lib/money";
import type { GuardDeps } from "@/server/auth/guards";
import type { KeyValueStore } from "@/server/kv";

/** rateScaled: base-currency units per 1 unit of `currency`, times RATE_SCALE (1_000_000) from src/lib/money.ts. */
export interface RateRecord {
  currency: CurrencyCode;
  rateScaled: bigint;
  updatedAt: Date;
  updatedByName: string | null;
}

export interface HistoryRecord {
  id: string;
  currency: CurrencyCode;
  oldRateScaled: bigint | null;
  newRateScaled: bigint;
  reason: string | null;
  changedById: string | null;
  changedByName: string | null;
  changedAt: Date;
}

export interface SetRateInput {
  currency: CurrencyCode;
  rateScaled: bigint;
  reason: string | null;
  userId: string;
  now: Date;
}

export interface SetRateResult {
  /** False when the new rate equals the stored one: nothing is written. */
  changed: boolean;
  rate: RateRecord;
}

export interface HistoryQuery {
  currency: CurrencyCode | null;
  limit: number;
  before: Date | null;
}

// Every method takes companyId first and only ever touches that company's rows.
export interface CurrencyRepo {
  baseCurrency(companyId: string): Promise<CurrencyCode | null>;
  listRates(companyId: string): Promise<RateRecord[]>;
  /** Upserts the rate and writes the ExchangeRateHistory row in the same transaction. */
  setRate(companyId: string, input: SetRateInput): Promise<SetRateResult>;
  history(companyId: string, query: HistoryQuery): Promise<HistoryRecord[]>;
}

export interface CurrencyDeps extends GuardDeps {
  readonly appUrl: string;
  readonly now: () => Date;
  readonly repo: CurrencyRepo;
  /** Read-only on purpose: the view currency is owned by /api/me/preferences. */
  readonly kv: Pick<KeyValueStore, "get">;
}