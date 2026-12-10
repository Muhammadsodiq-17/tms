import { getFinanceDeps } from "@/server/finance/deps";
import { handleGetInvoice, handleUpdateInvoice } from "@/server/invoices/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: Context): Promise<Response> {
  return handleGetInvoice(request, getFinanceDeps(), (await context.params).id);
}

export async function PATCH(request: Request, context: Context): Promise<Response> {
  return handleUpdateInvoice(request, getFinanceDeps(), (await context.params).id);
}
