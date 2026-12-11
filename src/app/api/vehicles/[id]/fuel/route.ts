import { getFleetDeps } from "@/server/fleet/deps";
import { handleCreateFuel, handleListFuel } from "@/server/fuel/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context): Promise<Response> {
  return handleListFuel(request, getFleetDeps(), (await params).id);
}

export async function POST(request: Request, { params }: Context): Promise<Response> {
  return handleCreateFuel(request, getFleetDeps(), (await params).id);
}