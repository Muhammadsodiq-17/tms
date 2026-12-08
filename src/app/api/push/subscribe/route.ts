import { getNotificationDeps } from "@/server/notifications/deps";
import { handlePushConfig, handleSubscribe, handleUnsubscribe } from "@/server/push/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handlePushConfig(request, getNotificationDeps(), process.env.PUSH_VAPID_PUBLIC_KEY);
}

export async function POST(request: Request): Promise<Response> {
  return handleSubscribe(request, getNotificationDeps());
}

export async function DELETE(request: Request): Promise<Response> {
  return handleUnsubscribe(request, getNotificationDeps());
}