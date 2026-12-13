import { getCalculatorDeps } from "@/server/calculator/deps";
import { handleCreateRateCard, handleListRateCards } from "@/server/calculator/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleListRateCards(request, getCalculatorDeps());
}

export function POST(request: Request): Promise<Response> {
  return handleCreateRateCard(request, getCalculatorDeps());
}