import { handleListNotifications, handleMarkRead } from "@/server/notifications/handlers";
import { getNotificationDeps } from "@/server/notifications/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleListNotifications(request, getNotificationDeps());
}

export async function POST(request: Request): Promise<Response> {
  return handleMarkRead(request, getNotificationDeps());
}