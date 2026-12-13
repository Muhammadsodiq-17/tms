import { getAdminDeps } from "@/server/admin/deps";
import { getCompany, updateCompany } from "@/server/admin/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, { params }: Context): Promise<Response> {
  return getCompany(request, (await params).id, getAdminDeps());
}

export async function PATCH(request: Request, { params }: Context): Promise<Response> {
  return updateCompany(request, (await params).id, getAdminDeps());
}