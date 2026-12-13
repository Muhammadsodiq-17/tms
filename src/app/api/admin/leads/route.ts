import { listLeads } from "@/server/admin/extras";
import { getExtrasDeps } from "@/server/admin/extras-repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return listLeads(request, getExtrasDeps());
}