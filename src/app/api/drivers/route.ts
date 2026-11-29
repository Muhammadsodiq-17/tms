import { getDomainDeps } from "@/server/domain/deps";
import { handleCreateDriver, handleListDrivers } from "@/server/drivers/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleListDrivers(request, getDomainDeps());
}

export function POST(request: Request): Promise<Response> {
  return handleCreateDriver(request, getDomainDeps());
}