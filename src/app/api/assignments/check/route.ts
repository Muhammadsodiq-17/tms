import { handleCheckAssignment } from "@/server/assignment/handlers";
import { getComplianceDeps } from "@/server/compliance/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return handleCheckAssignment(request, getComplianceDeps());
}