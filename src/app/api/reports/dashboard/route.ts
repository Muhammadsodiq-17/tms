import { getReportsDeps } from "@/server/reports/deps";
import { handleDashboard } from "@/server/reports/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleDashboard(request, getReportsDeps());
}