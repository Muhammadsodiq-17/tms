import { getFleetDeps } from "@/server/fleet/deps";
import { handleCreateMaintenance, handleListMaintenance } from "@/server/maintenance/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context): Promise<Response> {
  return handleListMaintenance(request, getFleetDeps(), (await params).id);
}

export async function POST(request: Request, { params }: Context): Promise<Response> {
  return handleCreateMaintenance(request, getFleetDeps(), (await params).id);
}