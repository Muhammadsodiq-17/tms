import { getDomainDeps } from "@/server/domain/deps";
import { handleDeleteVehicle, handleGetVehicle, handleUpdateVehicle } from "@/server/vehicles/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context): Promise<Response> {
  return handleGetVehicle(request, getDomainDeps(), (await context.params).id);
}

export async function PATCH(request: Request, context: Context): Promise<Response> {
  return handleUpdateVehicle(request, getDomainDeps(), (await context.params).id);
}

export async function DELETE(request: Request, context: Context): Promise<Response> {
  return handleDeleteVehicle(request, getDomainDeps(), (await context.params).id);
}