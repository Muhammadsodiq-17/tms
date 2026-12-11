import { getBillingDeps } from "@/server/plans/billing-deps";
import { handleActivatePlan, handleGetSubscription } from "@/server/plans/billing-handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleGetSubscription(request, getBillingDeps());
}

export function POST(request: Request): Promise<Response> {
  return handleActivatePlan(request, getBillingDeps());
}