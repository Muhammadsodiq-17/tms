import { getFinanceDeps } from "@/server/finance/deps";
import { handleVoidPayment } from "@/server/payments/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleVoidPayment(request, getFinanceDeps(), (await context.params).id);
}
