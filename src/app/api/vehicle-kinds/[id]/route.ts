import { getDomainDeps } from "@/server/domain/deps";
import { handleDeleteVehicleKind, handleUpdateVehicleKind } from "@/server/vehicle-kinds/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: Context): Promise<Response> {
  return handleUpdateVehicleKind(request, getDomainDeps(), (await context.params).id);
}

export async function DELETE(request: Request, context: Context): Promise<Response> {
  return handleDeleteVehicleKind(request, getDomainDeps(), (await context.params).id);
}