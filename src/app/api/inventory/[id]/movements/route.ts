import { getFleetDeps } from "@/server/fleet/deps";
import { handleCreateMovement } from "@/server/inventory/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context): Promise<Response> {
  return handleCreateMovement(request, getFleetDeps(), (await params).id);
}