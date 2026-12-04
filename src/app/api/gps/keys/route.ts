import { getGpsDeps } from "@/server/gps/deps";
import { handleGetKey, handleKeyAction } from "@/server/gps/integration";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleGetKey(request, getGpsDeps());
}

export async function POST(request: Request): Promise<Response> {
  return handleKeyAction(request, getGpsDeps());
}