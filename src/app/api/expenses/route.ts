import { getExpensesDeps } from "@/server/expenses/deps";
import { handleCreateExpense, handleListExpenses } from "@/server/expenses/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleListExpenses(request, getExpensesDeps());
}

export function POST(request: Request): Promise<Response> {
  return handleCreateExpense(request, getExpensesDeps());
}