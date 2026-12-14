import { ApiError, handle, jsonResponse } from "@/server/http";
import type { WebhookStatus } from "@/server/integrations/webhook-log";
import { handleBotMessage } from "./bot";
import type { TelegramDeps } from "./ports";

const MAX_UPDATE_BYTES = 64 * 1024;

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function updateIdOf(body: unknown): string | null {
  if (typeof body !== "object" || body === null || !("update_id" in body)) return null;
  const id = body.update_id;
  return typeof id === "number" && Number.isSafeInteger(id) && id >= 0 ? String(id) : null;
}

async function processUpdate(deps: TelegramDeps, body: unknown): Promise<WebhookStatus> {
  const message = deps.telegram.parseUpdate(body);
  if (message === null) return "IGNORED";
  // A failing limiter blocks the message instead of letting it through.
  const allowed = await deps.limiter.hit(`chat:${message.chatId}`).catch(() => false);
  if (!allowed) return "RATE_LIMITED";
  await handleBotMessage(deps, message);
  return "PROCESSED";
}

/** Closed unless the provider can prove the request is its own (the stub never does). */
export function handleWebhook(request: Request, deps: TelegramDeps): Promise<Response> {
  return handle(async () => {
    if (!deps.telegram.verifyWebhook(request)) throw new ApiError(403, "FORBIDDEN");
    if (Number(request.headers.get("content-length") ?? 0) > MAX_UPDATE_BYTES) throw new ApiError(413, "BODY_TOO_LARGE");
    const raw = await request.text().catch(() => "");
    if (Buffer.byteLength(raw) > MAX_UPDATE_BYTES) throw new ApiError(413, "BODY_TOO_LARGE");
    const body = parseJson(raw);

    const log = deps.webhooks;
    const eventId = updateIdOf(body);
    if (log !== undefined && eventId !== null && !(await log.claim("telegram", eventId, deps.now()))) {
      return jsonResponse({ ok: true });
    }
    let status: WebhookStatus = "FAILED";
    try {
      status = await processUpdate(deps, body);
    } finally {
      if (log !== undefined && eventId !== null) await log.finish("telegram", eventId, status).catch(() => undefined);
    }
    return jsonResponse({ ok: true });
  });
}