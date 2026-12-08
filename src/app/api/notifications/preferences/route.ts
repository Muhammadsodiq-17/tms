import { getNotificationDeps } from "@/server/notifications/deps";
import { handleGetPreferences, handleSetPreference } from "@/server/notifications/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleGetPreferences(request, getNotificationDeps());
}

export async function PUT(request: Request): Promise<Response> {
  return handleSetPreference(request, getNotificationDeps());
}