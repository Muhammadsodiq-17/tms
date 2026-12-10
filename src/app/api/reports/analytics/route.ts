import { getReportsDeps } from "@/server/reports/deps";
import { handleAnalytics } from "@/server/reports/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleAnalytics(request, getReportsDeps());
}