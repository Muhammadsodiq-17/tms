import { getCalculatorDeps } from "@/server/calculator/deps";
import { handleDeleteRateCard, handleGetRateCard, handleUpdateRateCard } from "@/server/calculator/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  const { id } = await context.params;
  return handleGetRateCard(request, getCalculatorDeps(), id);
}

export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  const { id } = await context.params;
  return handleUpdateRateCard(request, getCalculatorDeps(), id);
}

export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  const { id } = await context.params;
  return handleDeleteRateCard(request, getCalculatorDeps(), id);
}