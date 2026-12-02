import { getDomainDeps } from "@/server/domain/deps";
import { handleCreateVehicle, handleListVehicles } from "@/server/vehicles/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleListVehicles(request, getDomainDeps());
}

export async function POST(request: Request): Promise<Response> {
  return handleCreateVehicle(request, getDomainDeps());
}