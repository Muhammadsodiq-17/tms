import { getPlanRequestDeps } from "@/server/plans/request-deps";
import { handleGetPlanRequest, handleSubmitPlanRequest } from "@/server/plans/requests";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleGetPlanRequest(request, getPlanRequestDeps());
}

export function POST(request: Request): Promise<Response> {
  return handleSubmitPlanRequest(request, getPlanRequestDeps());
}
