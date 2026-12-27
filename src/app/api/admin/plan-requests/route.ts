import { getPlanRequestDeps } from "@/server/plans/request-deps";
import { handleListPendingRequests } from "@/server/plans/requests";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleListPendingRequests(request, getPlanRequestDeps());
}
