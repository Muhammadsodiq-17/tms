import { getCurrencyDeps } from "@/server/currency/deps";
import { handleListRates, handleSetRate } from "@/server/currency/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleListRates(request, getCurrencyDeps());
}

export async function PUT(request: Request): Promise<Response> {
  return handleSetRate(request, getCurrencyDeps());
}

export async function POST(request: Request): Promise<Response> {
  return handleSetRate(request, getCurrencyDeps());
}