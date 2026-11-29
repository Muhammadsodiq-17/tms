import { handleDeleteClient, handleGetClient, handleUpdateClient } from "@/server/clients/handlers";
import { getDomainDeps } from "@/server/domain/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context): Promise<Response> {
  return handleGetClient(request, getDomainDeps(), (await context.params).id);
}

export async function PATCH(request: Request, context: Context): Promise<Response> {
  return handleUpdateClient(request, getDomainDeps(), (await context.params).id);
}

export async function DELETE(request: Request, context: Context): Promise<Response> {
  return handleDeleteClient(request, getDomainDeps(), (await context.params).id);
}