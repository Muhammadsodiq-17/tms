import { minorToJson } from "@/lib/money";
import { requirePermission, type AuthContext } from "@/server/auth/guards";
import { parseId } from "@/server/domain/http";
import { assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import { requireWritable } from "@/server/plans/writable";
import type { ExpenseRecord, ExpensesDeps } from "./ports";
import { createExpenseSchema, parseExpenseListParams, updateExpenseSchema } from "./schema";
import {
  createExpense,
  deleteExpense,
  getExpense,
  listExpenses,
  updateExpense,
  type CurrencyTotals,
} from "./service";

/** receiptKey is deliberately absent: it is not writable or readable through this API. */
export function expenseJson(expense: ExpenseRecord) {
  return {
    id: expense.id,
    category: expense.category,
    amountMinor: minorToJson(expense.amountMinor),
    currency: expense.currency,
    incurredAt: expense.incurredAt.toISOString(),
    description: expense.description,
    orderId: expense.orderId,
    orderNumber: expense.orderNumber,
    vehicleId: expense.vehicleId,
    vehiclePlate: expense.vehiclePlate,
    driverId: expense.driverId,
    driverName: expense.driverName,
    source: expense.source,
    createdAt: expense.createdAt.toISOString(),
  };
}

/** One entry per currency; amounts of different currencies are never added together. */
export function totalsJson(totals: readonly CurrencyTotals[]) {
  return totals.map((entry) => ({
    currency: entry.currency,
    totalMinor: minorToJson(entry.totalMinor),
    count: entry.count,
    byCategory: entry.byCategory.map((row) => ({
      category: row.category,
      totalMinor: minorToJson(row.totalMinor),
      count: row.count,
    })),
  }));
}

function requireFinanceViewer(request: Request, deps: ExpensesDeps): Promise<AuthContext> {
  return requirePermission("FINANCE", "VIEW")(request, deps);
}

/** FINANCE permission for the action, then the expired-subscription write block. Reads are never blocked. */
async function requireFinanceEditor(
  request: Request,
  deps: ExpensesDeps,
  action: "EDIT" | "DELETE" = "EDIT",
): Promise<AuthContext> {
  const ctx = await requirePermission("FINANCE", action)(request, deps);
  await requireWritable(request, deps, ctx);
  return ctx;
}

export function handleListExpenses(request: Request, deps: ExpensesDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requireFinanceViewer(request, deps);
    const query = parseExpenseListParams(new URL(request.url).searchParams);
    const result = await listExpenses(deps, ctx.companyId, query);
    return jsonResponse({
      items: result.items.map(expenseJson),
      total: result.total,
      totals: totalsJson(result.totals),
    });
  });
}

export function handleCreateExpense(request: Request, deps: ExpensesDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requireFinanceEditor(request, deps);
    const fields = await readJson(request, createExpenseSchema);
    return jsonResponse({ expense: expenseJson(await createExpense(deps, ctx.companyId, fields)) }, 201);
  });
}

export function handleGetExpense(request: Request, deps: ExpensesDeps, id: string): Promise<Response> {
  return handle(async () => {
    const ctx = await requireFinanceViewer(request, deps);
    return jsonResponse({ expense: expenseJson(await getExpense(deps, ctx.companyId, parseId(id))) });
  });
}

export function handleUpdateExpense(request: Request, deps: ExpensesDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requireFinanceEditor(request, deps);
    const recordId = parseId(id);
    const fields = await readJson(request, updateExpenseSchema);
    return jsonResponse({ expense: expenseJson(await updateExpense(deps, ctx.companyId, recordId, fields)) });
  });
}

export function handleDeleteExpense(request: Request, deps: ExpensesDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requireFinanceEditor(request, deps, "DELETE");
    await deleteExpense(deps, ctx.companyId, parseId(id));
    return jsonResponse({ ok: true });
  });
}