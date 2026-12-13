import { getAdminDeps } from "@/server/admin/deps";
import { listCompanies } from "@/server/admin/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return listCompanies(request, getAdminDeps());
}