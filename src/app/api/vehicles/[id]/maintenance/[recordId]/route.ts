import { getFleetDeps } from "@/server/fleet/deps";
import { handleClearReminder, handleDeleteMaintenance } from "@/server/maintenance/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; recordId: string }> };

export async function PATCH(request: Request, { params }: Context): Promise<Response> {
  const { id, recordId } = await params;
  return handleClearReminder(request, getFleetDeps(), id, recordId);
}

export async function DELETE(request: Request, { params }: Context): Promise<Response> {
  const { id, recordId } = await params;
  return handleDeleteMaintenance(request, getFleetDeps(), id, recordId);
}