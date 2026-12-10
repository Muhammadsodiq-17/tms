import { getFinanceDeps } from "@/server/finance/deps";
import { handleInvoicePdf } from "@/server/invoices/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleInvoicePdf(request, getFinanceDeps(), (await context.params).id);
}
