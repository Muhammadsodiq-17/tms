import { getDomainDeps } from "@/server/domain/deps";
import { handleCreateVehicleKind, handleListVehicleKinds } from "@/server/vehicle-kinds/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleListVehicleKinds(request, getDomainDeps());
}

export function POST(request: Request): Promise<Response> {
  return handleCreateVehicleKind(request, getDomainDeps());
}