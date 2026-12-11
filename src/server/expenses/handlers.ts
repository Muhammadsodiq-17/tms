import { minorToJson } from "@/lib/money";
import { requirePermission } from "@/server/auth/guards";
import { parseId } from "@/server/domain/http";
import { assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import { requireWritable } from "@/server/plans/writable";
import type { ExpenseRecord, ExpensesDeps } from "./ports";
import { createExpenseSchema, parseExpenseListParams, updateExpenseSchema } from "./schema";
import type { CurrencyTotals } from "./service";
import { createExpense, deleteExpense, getExpense, listExpenses, updateExpense } from "./service";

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
    readOnly: expense.source !== null,
    createdAt: expense.createdAt.toISOString(),
  };
}

export function totalsJson(totals: readonly CurrencyTotals[]) {
  return totals.map((entry) => ({
    currency: entry.currency,
    totalMinor: minorToJson(entry.totalMinor),
    count: entry.count,
    byCategory: entry.byCategory.map((line) => ({
      category: line.category,
      totalMinor: minorToJson(line.totalMinor),
      count: line.count,
    })),
  }));
}

export function handleListExpenses(request: Request, deps: ExpensesDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("FINANCE", "VIEW")(request, deps);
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
    const ctx = await requirePermission("FINANCE", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    const fields = await readJson(request, createExpenseSchema);
    const expense = await createExpense(deps, ctx.companyId, fields);
    return jsonResponse({ expense: expenseJson(expense) }, 201);
  });
}

export function handleGetExpense(request: Request, deps: ExpensesDeps, id: string): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("FINANCE", "VIEW")(request, deps);
    const expense = await getExpense(deps, ctx.companyId, parseId(id));
    return jsonResponse({ expense: expenseJson(expense) });
  });
}

export function handleUpdateExpense(request: Request, deps: ExpensesDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("FINANCE", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    const recordId = parseId(id);
    const fields = await readJson(request, updateExpenseSchema);
    const expense = await updateExpense(deps, ctx.companyId, recordId, fields);
    return jsonResponse({ expense: expenseJson(expense) });
  });
}

export function handleDeleteExpense(request: Request, deps: ExpensesDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("FINANCE", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    await deleteExpense(deps, ctx.companyId, parseId(id));
    return jsonResponse({ ok: true });
  });
}