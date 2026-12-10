import { getFinanceDeps } from "@/server/finance/deps";
import { handleRecordPayment } from "@/server/payments/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleRecordPayment(request, getFinanceDeps(), (await context.params).id);
}
