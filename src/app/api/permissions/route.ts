import { getDeps } from "@/server/deps";
import { handleGetPermissions, handleUpdatePermissions } from "@/server/permissions/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleGetPermissions(request, getDeps());
}

export function PUT(request: Request): Promise<Response> {
  return handleUpdatePermissions(request, getDeps());
}