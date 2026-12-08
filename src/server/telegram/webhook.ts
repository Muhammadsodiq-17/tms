import { ApiError, handle, jsonResponse } from "@/server/http";
import { handleBotMessage } from "./bot";
import type { TelegramDeps } from "./ports";

const MAX_UPDATE_BYTES = 64 * 1024;

/** Closed unless the provider can prove the request is its own (the stub never does). */
export function handleWebhook(request: Request, deps: TelegramDeps): Promise<Response> {
  return handle(async () => {
    if (!deps.telegram.verifyWebhook(request)) throw new ApiError(403, "FORBIDDEN");
    if (Number(request.headers.get("content-length") ?? 0) > MAX_UPDATE_BYTES) throw new ApiError(413, "BODY_TOO_LARGE");
    const body: unknown = await request.json().catch(() => null);
    const message = deps.telegram.parseUpdate(body);
    if (message === null) return jsonResponse({ ok: true });
    // A failing limiter blocks the message instead of letting it through.
    const allowed = await deps.limiter.hit(`chat:${message.chatId}`).catch(() => false);
    if (allowed) await handleBotMessage(deps, message);
    return jsonResponse({ ok: true });
  });
}