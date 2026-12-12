import { getExpensesDeps } from "@/server/expenses/deps";
import { handleDeleteExpense, handleGetExpense, handleUpdateExpense } from "@/server/expenses/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  const { id } = await context.params;
  return handleGetExpense(request, getExpensesDeps(), id);
}

export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  const { id } = await context.params;
  return handleUpdateExpense(request, getExpensesDeps(), id);
}

export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  const { id } = await context.params;
  return handleDeleteExpense(request, getExpensesDeps(), id);
}