import { getIntegrationAdminDeps } from "@/server/integrations/deps";
import { handleCheckIntegrations, handleListIntegrations } from "@/server/integrations/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleListIntegrations(request, getIntegrationAdminDeps());
}

export function POST(request: Request): Promise<Response> {
  return handleCheckIntegrations(request, getIntegrationAdminDeps());
}