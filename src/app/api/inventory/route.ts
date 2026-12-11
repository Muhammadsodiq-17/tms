import { getFleetDeps } from "@/server/fleet/deps";
import { handleCreateItem, handleListItems } from "@/server/inventory/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleListItems(request, getFleetDeps());
}

export async function POST(request: Request): Promise<Response> {
  return handleCreateItem(request, getFleetDeps());
}