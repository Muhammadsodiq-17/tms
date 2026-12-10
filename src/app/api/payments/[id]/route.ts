import { getFinanceDeps } from "@/server/finance/deps";
import { handleGetPayment } from "@/server/payments/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleGetPayment(request, getFinanceDeps(), (await context.params).id);
}
