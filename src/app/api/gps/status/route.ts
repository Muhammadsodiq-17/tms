import { getGpsDeps } from "@/server/gps/deps";
import { handleGpsStatus } from "@/server/gps/integration";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleGpsStatus(request, getGpsDeps());
}