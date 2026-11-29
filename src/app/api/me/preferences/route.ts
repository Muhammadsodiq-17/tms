import { getDeps } from "@/server/deps";
import { handleGetPreferences, handleUpdatePreferences } from "@/server/me/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleGetPreferences(request, getDeps());
}

export function PATCH(request: Request): Promise<Response> {
  return handleUpdatePreferences(request, getDeps());
}