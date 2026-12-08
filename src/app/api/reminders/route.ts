import { handleReminders } from "@/server/reminders/handlers";
import { getRemindersDeps } from "@/server/reminders/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleReminders(request, getRemindersDeps());
}