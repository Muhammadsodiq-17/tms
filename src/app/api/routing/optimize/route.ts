import { getRoutingDeps } from "@/server/routing/deps";
import { handleOptimizeRoute } from "@/server/routing/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return handleOptimizeRoute(request, getRoutingDeps());
}