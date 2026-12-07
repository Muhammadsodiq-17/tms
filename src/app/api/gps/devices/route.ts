import { getGpsDeps } from "@/server/gps/deps";
import { handleListDevices } from "@/server/gps/view-handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleListDevices(request, getGpsDeps());
}