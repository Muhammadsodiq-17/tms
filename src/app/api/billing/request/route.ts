import { getBillingDeps } from "@/server/plans/billing-deps";
import { handleBillingRequest } from "@/server/plans/billing-handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return handleBillingRequest(request, getBillingDeps());
}