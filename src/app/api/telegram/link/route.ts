import { handleLinkAction, handleLinkStatus } from "@/server/telegram/link";
import { getTelegramDeps } from "@/server/telegram/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleLinkStatus(request, getTelegramDeps());
}

export async function POST(request: Request): Promise<Response> {
  return handleLinkAction(request, getTelegramDeps());
}