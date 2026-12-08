import { getTelegramDeps } from "@/server/telegram/deps";
import { handleWebhook } from "@/server/telegram/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return handleWebhook(request, getTelegramDeps());
}