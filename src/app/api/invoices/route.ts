import { getFinanceDeps } from "@/server/finance/deps";
import { handleCreateInvoice, handleListInvoices } from "@/server/invoices/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleListInvoices(request, getFinanceDeps());
}

export async function POST(request: Request): Promise<Response> {
  return handleCreateInvoice(request, getFinanceDeps());
}
