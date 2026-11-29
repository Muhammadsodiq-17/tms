import { getComplianceDeps } from "@/server/compliance/deps";
import { handleGetPolicy, handleUpdatePolicy } from "@/server/documents/policy-handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleGetPolicy(request, getComplianceDeps());
}

export function PUT(request: Request): Promise<Response> {
  return handleUpdatePolicy(request, getComplianceDeps());
}