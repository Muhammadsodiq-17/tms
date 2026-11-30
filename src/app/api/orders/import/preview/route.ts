import { handleImportPreview } from "@/server/import/handlers";
import { getOrdersDeps } from "@/server/orders/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return handleImportPreview(request, getOrdersDeps());
}