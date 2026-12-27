import { getPlanRequestDeps } from "@/server/plans/request-deps";
import { handleDecidePlanRequest } from "@/server/plans/requests";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleDecidePlanRequest(request, (await params).id, getPlanRequestDeps());
}
