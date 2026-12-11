import { getFleetDeps } from "@/server/fleet/deps";
import { handleUpdateFuelSettings } from "@/server/fuel/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PUT(request: Request): Promise<Response> {
  return handleUpdateFuelSettings(request, getFleetDeps());
}