import { handleCreateCompany } from "@/server/company/handlers";
import { getDeps } from "@/server/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return handleCreateCompany(request, getDeps());
}