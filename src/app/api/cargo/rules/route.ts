import { handleGetRules, handleUpdateRules } from "@/server/cargo/handlers";
import { getComplianceDeps } from "@/server/compliance/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleGetRules(request, getComplianceDeps());
}

export function PUT(request: Request): Promise<Response> {
  return handleUpdateRules(request, getComplianceDeps());
}