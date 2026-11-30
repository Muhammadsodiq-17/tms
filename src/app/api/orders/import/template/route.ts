import { handleImportTemplate } from "@/server/import/handlers";
import { getOrdersDeps } from "@/server/orders/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleImportTemplate(request, getOrdersDeps());
}