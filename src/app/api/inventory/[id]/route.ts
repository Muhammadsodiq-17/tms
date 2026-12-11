import { getFleetDeps } from "@/server/fleet/deps";
import { handleDeleteItem, handleGetItem, handleUpdateItem } from "@/server/inventory/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context): Promise<Response> {
  return handleGetItem(request, getFleetDeps(), (await params).id);
}

export async function PATCH(request: Request, { params }: Context): Promise<Response> {
  return handleUpdateItem(request, getFleetDeps(), (await params).id);
}

export async function DELETE(request: Request, { params }: Context): Promise<Response> {
  return handleDeleteItem(request, getFleetDeps(), (await params).id);
}