import { getBillingDeps } from "@/server/plans/billing-deps";
import { handleAddOnAction, handleListAddOns } from "@/server/plans/billing-handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleListAddOns(request, getBillingDeps());
}

export function POST(request: Request): Promise<Response> {
  return handleAddOnAction(request, getBillingDeps());
}