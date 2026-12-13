import { getCalculatorDeps } from "@/server/calculator/deps";
import { handleEstimate } from "@/server/calculator/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return handleEstimate(request, getCalculatorDeps());
}