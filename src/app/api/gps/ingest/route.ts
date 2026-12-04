import { getGpsDeps } from "@/server/gps/deps";
import { handleIngest } from "@/server/gps/ingest-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return handleIngest(request, getGpsDeps());
}