import type { Currency, ExpenseCategory } from "@prisma/client";
import { CURRENCIES } from "@/lib/money";
import { notFound } from "@/server/domain/http";
import { ApiError } from "@/server/http";
import type {
  ExpenseFailure,
  ExpenseInput,
  ExpenseListQuery,
  ExpenseRecord,
  ExpensesDeps,
  ExpenseTotalsRow,
} from "./ports";
import type { CreateExpenseFields, UpdateExpenseFields } from "./schema";

type Deps = Pick<ExpensesDeps, "expenses" | "now">;

const DAY_MS = 86_400_000;

export interface CategoryTotal {
  category: ExpenseCategory;
  totalMinor: bigint;
  count: number;
}

/** Totals of one currency. Different currencies stay in separate entries. */
export interface CurrencyTotals {
  currency: Currency;
  totalMinor: bigint;
  count: number;
  byCategory: CategoryTotal[];
}

export function groupTotals(rows: readonly ExpenseTotalsRow[]): CurrencyTotals[] {
  const byCurrency = new Map<Currency, CurrencyTotals>();
  for (const row of rows) {
    let entry = byCurrency.get(row.currency);
    if (entry === undefined) {
      entry = { currency: row.currency, totalMinor: 0n, count: 0, byCategory: [] };
      byCurrency.set(row.currency, entry);
    }
    entry.totalMinor += row.totalMinor;
    entry.count += row.count;
    entry.byCategory.push({ category: row.category, totalMinor: row.totalMinor, count: row.count });
  }
  const order = (currency: Currency): number => CURRENCIES.findIndex((code) => code === currency);
  return [...byCurrency.values()].sort((a, b) => order(a.currency) - order(b.currency));
}

export async function listExpenses(deps: Deps, companyId: string, query: ExpenseListQuery) {
  const [page, rows] = await Promise.all([
    deps.expenses.list(companyId, query),
    deps.expenses.totals(companyId, query),
  ]);
  return { items: page.items, total: page.total, totals: groupTotals(rows) };
}

export async function getExpense(deps: Deps, companyId: string, id: string): Promise<ExpenseRecord> {
  const expense = await deps.expenses.find(companyId, id);
  if (expense === null) throw notFound();
  return expense;
}

function assertAmount(amountMinor: bigint): void {
  if (amountMinor <= 0n) throw new ApiError(400, "INVALID_AMOUNT");
}

/** A day typed in any timezone is fine; more than one day ahead of the server clock is not. */
function assertNotFuture(deps: Deps, incurredAt: Date): void {
  if (incurredAt.getTime() > deps.now().getTime() + DAY_MS) throw new ApiError(400, "FUTURE_DATE");
}

async function assertRefs(
  deps: Deps,
  companyId: string,
  refs: { orderId: string | null; vehicleId: string | null; driverId: string | null },
): Promise<void> {
  if (refs.orderId === null && refs.vehicleId === null && refs.driverId === null) return;
  const missing = await deps.expenses.missingRefs(companyId, refs);
  const first = missing[0];
  if (first === "order") throw new ApiError(400, "ORDER_NOT_FOUND");
  if (first === "vehicle") throw new ApiError(400, "VEHICLE_NOT_FOUND");
  if (first === "driver") throw new ApiError(400, "DRIVER_NOT_FOUND");
}

function failure(result: ExpenseFailure): ApiError {
  if (result.reason === "LINKED") return new ApiError(409, "LINKED_EXPENSE", { source: result.source });
  return notFound();
}

export async function createExpense(deps: Deps, companyId: string, fields: CreateExpenseFields): Promise<ExpenseRecord> {
  assertAmount(fields.amountMinor);
  assertNotFuture(deps, fields.incurredAt);
  const input: ExpenseInput = {
    category: fields.category,
    amountMinor: fields.amountMinor,
    currency: fields.currency,
    incurredAt: fields.incurredAt,
    description: fields.description ?? null,
    orderId: fields.orderId ?? null,
    vehicleId: fields.vehicleId ?? null,
    driverId: fields.driverId ?? null,
  };
  await assertRefs(deps, companyId, input);
  return deps.expenses.create(companyId, input);
}

export async function updateExpense(
  deps: Deps,
  companyId: string,
  id: string,
  fields: UpdateExpenseFields,
): Promise<ExpenseRecord> {
  const patch: Partial<ExpenseInput> = {};
  if (fields.category !== undefined) patch.category = fields.category;
  if (fields.amountMinor !== undefined) {
    assertAmount(fields.amountMinor);
    patch.amountMinor = fields.amountMinor;
  }
  if (fields.currency !== undefined) patch.currency = fields.currency;
  if (fields.incurredAt !== undefined) {
    assertNotFuture(deps, fields.incurredAt);
    patch.incurredAt = fields.incurredAt;
  }
  if (fields.description !== undefined) patch.description = fields.description;
  if (fields.orderId !== undefined) patch.orderId = fields.orderId;
  if (fields.vehicleId !== undefined) patch.vehicleId = fields.vehicleId;
  if (fields.driverId !== undefined) patch.driverId = fields.driverId;

  await assertRefs(deps, companyId, {
    orderId: patch.orderId ?? null,
    vehicleId: patch.vehicleId ?? null,
    driverId: patch.driverId ?? null,
  });
  const result = await deps.expenses.update(companyId, id, patch);
  if (!result.ok) throw failure(result);
  return result.expense;
}

export async function deleteExpense(deps: Deps, companyId: string, id: string): Promise<void> {
  const result = await deps.expenses.delete(companyId, id);
  if (!result.ok) throw failure(result);
}