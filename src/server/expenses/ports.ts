import type { Currency, ExpenseCategory } from "@prisma/client";
import type { GuardDeps } from "@/server/auth/guards";
import type { EntitlementRepo } from "@/server/plans/ports";

export const EXPENSE_CATEGORIES = ["FUEL", "TOLL", "REPAIR", "SALARY", "CUSTOMS", "OTHER"] as const satisfies readonly ExpenseCategory[];

/** Set when the row was created by a fuel entry or a maintenance record. Such rows are read-only here. */
export type ExpenseSource = "FUEL" | "MAINTENANCE";
export type SourceFilter = "all" | "manual" | "linked";

export interface ExpenseRecord {
  id: string;
  category: ExpenseCategory;
  amountMinor: bigint;
  currency: Currency;
  incurredAt: Date;
  description: string | null;
  orderId: string | null;
  orderNumber: string | null;
  vehicleId: string | null;
  vehiclePlate: string | null;
  driverId: string | null;
  driverName: string | null;
  source: ExpenseSource | null;
  createdAt: Date;
}

export interface ExpenseInput {
  category: ExpenseCategory;
  amountMinor: bigint;
  currency: Currency;
  incurredAt: Date;
  description: string | null;
  orderId: string | null;
  vehicleId: string | null;
  driverId: string | null;
}

export interface ExpenseFilter {
  category: ExpenseCategory | null;
  currency: Currency | null;
  source: SourceFilter;
  orderId: string | null;
  vehicleId: string | null;
  driverId: string | null;
  /** Inclusive instants: start of the first day, end of the last day (UTC). */
  from: Date | null;
  to: Date | null;
  q: string | null;
}

export interface ExpenseListQuery extends ExpenseFilter {
  limit: number;
  offset: number;
}

/** One row per currency and category. Amounts of different currencies are never added together. */
export interface ExpenseTotalsRow {
  currency: Currency;
  category: ExpenseCategory;
  totalMinor: bigint;
  count: number;
}

export type ExpenseRefName = "order" | "vehicle" | "driver";

export type ExpenseFailure = { ok: false; reason: "NOT_FOUND" } | { ok: false; reason: "LINKED"; source: ExpenseSource };
export type ExpenseWriteResult = { ok: true; expense: ExpenseRecord } | ExpenseFailure;
export type ExpenseDeleteResult = { ok: true } | ExpenseFailure;

// Every method takes companyId first and only ever touches that company's rows.
export interface ExpenseRepo {
  list(companyId: string, query: ExpenseListQuery): Promise<{ items: ExpenseRecord[]; total: number }>;
  totals(companyId: string, filter: ExpenseFilter): Promise<ExpenseTotalsRow[]>;
  find(companyId: string, id: string): Promise<ExpenseRecord | null>;
  /** Which of the given references do not exist inside this company. */
  missingRefs(
    companyId: string,
    refs: { orderId: string | null; vehicleId: string | null; driverId: string | null },
  ): Promise<ExpenseRefName[]>;
  create(companyId: string, input: ExpenseInput): Promise<ExpenseRecord>;
  /** Refuses rows linked to a fuel entry or a maintenance record. */
  update(companyId: string, id: string, patch: Partial<ExpenseInput>): Promise<ExpenseWriteResult>;
  delete(companyId: string, id: string): Promise<ExpenseDeleteResult>;
}

export interface ExpensesDeps extends GuardDeps {
  readonly appUrl: string;
  readonly now: () => Date;
  readonly entitlements?: EntitlementRepo;
  readonly expenses: ExpenseRepo;
}