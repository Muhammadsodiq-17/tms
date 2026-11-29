import { handleCreateClient, handleListClients } from "@/server/clients/handlers";
import { getDomainDeps } from "@/server/domain/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleListClients(request, getDomainDeps());
}

export function POST(request: Request): Promise<Response> {
  return handleCreateClient(request, getDomainDeps());
}