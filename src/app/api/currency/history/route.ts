import { getCurrencyDeps } from "@/server/currency/deps";
import { handleRateHistory } from "@/server/currency/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleRateHistory(request, getCurrencyDeps());
}