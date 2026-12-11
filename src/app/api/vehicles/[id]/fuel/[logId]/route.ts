import { getFleetDeps } from "@/server/fleet/deps";
import { handleDeleteFuel } from "@/server/fuel/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; logId: string }> };

export async function DELETE(request: Request, { params }: Context): Promise<Response> {
  const { id, logId } = await params;
  return handleDeleteFuel(request, getFleetDeps(), id, logId);
}