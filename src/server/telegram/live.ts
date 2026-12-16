import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { IncomingMessage, TelegramProvider } from "./provider";

export const SECRET_HEADER = "x-telegram-bot-api-secret-token";
const API = "https://api.telegram.org";
const TIMEOUT_MS = 8000;
const MAX_TEXT = 4096;

export interface TelegramLiveOptions {
  token?: string | undefined;
  webhookSecret?: string | undefined;
  fetchImpl?: typeof fetch | undefined;
}

const replySchema = z.object({ ok: z.boolean(), result: z.unknown().optional() });
const updateSchema = z.object({
  message: z.object({
    text: z.string().max(MAX_TEXT).optional(),
    chat: z.object({ id: z.number().int(), type: z.literal("private") }),
    from: z.object({ id: z.number().int() }).optional(),
    contact: z.object({ phone_number: z.string().min(1).max(32), user_id: z.number().int().optional() }).optional(),
  }),
});

/** Never throws: a fetch error can carry the URL, and the URL carries the token. */
export async function callTelegram(
  options: TelegramLiveOptions,
  method: string,
  payload: Readonly<Record<string, unknown>> = {},
): Promise<{ ok: boolean; result?: unknown }> {
  if (!options.token) return { ok: false };
  try {
    const response = await (options.fetchImpl ?? fetch)(`${API}/bot${options.token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const parsed = replySchema.safeParse(await response.json());
    return parsed.success && response.ok ? parsed.data : { ok: false };
  } catch {
    return { ok: false };
  }
}

const digest = (value: string): Buffer => createHash("sha256").update(value).digest();

export function createLiveTelegramProvider(options: TelegramLiveOptions): TelegramProvider {
  return {
    name: "live",
    async send(chatId, text, sendOptions) {
      const reply = await callTelegram(options, "sendMessage", {
        chat_id: chatId,
        text: text.slice(0, MAX_TEXT),
        ...(sendOptions?.replyMarkup === undefined ? {} : { reply_markup: sendOptions.replyMarkup }),
      });
      if (!reply.ok) throw new Error("TELEGRAM_SEND_FAILED");
    },
    verifyWebhook(request) {
      const given = request.headers.get(SECRET_HEADER);
      if (!options.webhookSecret || given === null) return false;
      return timingSafeEqual(digest(given), digest(options.webhookSecret));
    },
    parseUpdate(body): IncomingMessage | null {
      const parsed = updateSchema.safeParse(body);
      if (!parsed.success) return null;
      const { chat, text, from, contact } = parsed.data.message;
      const chatId = String(chat.id);
      if (contact === undefined) return text === undefined ? null : { chatId, text };
      const userId = contact.user_id === undefined ? null : String(contact.user_id);
      return {
        chatId,
        text: text ?? "",
        contact: { phoneNumber: contact.phone_number, userId },
        ...(from === undefined ? {} : { fromId: String(from.id) }),
      };
    },
  };
}

export async function checkTelegram(options: TelegramLiveOptions): Promise<string | null> {
  if (!options.token) return "NOT_CONFIGURED";
  return (await callTelegram(options, "getMe")).ok ? null : "REJECTED_OR_UNREACHABLE";
}