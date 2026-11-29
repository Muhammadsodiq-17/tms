import { getDomainDeps } from "@/server/domain/deps";
import { handleDeleteDriver, handleGetDriver, handleUpdateDriver } from "@/server/drivers/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context): Promise<Response> {
  return handleGetDriver(request, getDomainDeps(), (await context.params).id);
}

export async function PATCH(request: Request, context: Context): Promise<Response> {
  return handleUpdateDriver(request, getDomainDeps(), (await context.params).id);
}

export async function DELETE(request: Request, context: Context): Promise<Response> {
  return handleDeleteDriver(request, getDomainDeps(), (await context.params).id);
}