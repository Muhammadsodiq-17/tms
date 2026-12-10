import { getFinanceDeps } from "@/server/finance/deps";
import { handleListPayments } from "@/server/payments/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleListPayments(request, getFinanceDeps());
}
