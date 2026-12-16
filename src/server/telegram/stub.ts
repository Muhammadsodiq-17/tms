import { z } from "zod";
import type { IncomingMessage, TelegramProvider } from "./provider";

const MAX_RECORDED = 100;
const updateSchema = z.object({
  chatId: z.string().min(1).max(64),
  text: z.string().max(4096).optional(),
  fromId: z.string().min(1).max(64).optional(),
  contact: z.object({ phone_number: z.string().min(1).max(32), user_id: z.number().int().optional() }).optional(),
});

export interface StubTelegramProvider extends TelegramProvider {
  readonly sent: Array<{ chatId: string; text: string; replyMarkup?: object }>;
  fail: boolean;
}

/** The webhook stays closed unless a test opens it explicitly. The stub update shape is { chatId, text }. */
export function createStubTelegramProvider(options: { webhookOpen?: boolean } = {}): StubTelegramProvider {
  const sent: StubTelegramProvider["sent"] = [];
  const provider: StubTelegramProvider = {
    name: "stub",
    sent,
    fail: false,
    async send(chatId, text, sendOptions) {
      if (provider.fail) throw new Error("stub telegram failure");
      const replyMarkup = sendOptions?.replyMarkup;
      sent.push(replyMarkup === undefined ? { chatId, text } : { chatId, text, replyMarkup });
      if (sent.length > MAX_RECORDED) sent.shift();
    },
    verifyWebhook: () => options.webhookOpen === true,
    parseUpdate(body): IncomingMessage | null {
      const parsed = updateSchema.safeParse(body);
      if (!parsed.success) return null;
      const { chatId, text, fromId, contact } = parsed.data;
      if (contact === undefined) return text === undefined ? null : { chatId, text };
      const userId = contact.user_id === undefined ? null : String(contact.user_id);
      return {
        chatId,
        text: text ?? "",
        contact: { phoneNumber: contact.phone_number, userId },
        ...(fromId === undefined ? {} : { fromId }),
      };
    },
  };
  return provider;
}
