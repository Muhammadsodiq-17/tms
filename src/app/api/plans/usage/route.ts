import { getDomainDeps } from "@/server/domain/deps";
import { handlePlanUsage } from "@/server/plans/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handlePlanUsage(request, getDomainDeps());
}