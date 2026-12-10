import { getFinanceDeps } from "@/server/finance/deps";
import { handleVoidInvoice } from "@/server/invoices/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleVoidInvoice(request, getFinanceDeps(), (await context.params).id);
}
