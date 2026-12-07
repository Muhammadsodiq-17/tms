import { z } from "zod";
import type { IncomingMessage, TelegramProvider } from "./provider";

const MAX_RECORDED = 100;
const updateSchema = z.object({ chatId: z.string().min(1).max(64), text: z.string().max(4096) });

export interface StubTelegramProvider extends TelegramProvider {
  readonly sent: Array<{ chatId: string; text: string }>;
  fail: boolean;
}

/** The webhook stays closed unless a test opens it explicitly. The stub update shape is { chatId, text }. */
export function createStubTelegramProvider(options: { webhookOpen?: boolean } = {}): StubTelegramProvider {
  const sent: Array<{ chatId: string; text: string }> = [];
  const provider: StubTelegramProvider = {
    name: "stub",
    sent,
    fail: false,
    async send(chatId, text) {
      if (provider.fail) throw new Error("stub telegram failure");
      sent.push({ chatId, text });
      if (sent.length > MAX_RECORDED) sent.shift();
    },
    verifyWebhook: () => options.webhookOpen === true,
    parseUpdate(body): IncomingMessage | null {
      const parsed = updateSchema.safeParse(body);
      return parsed.success ? parsed.data : null;
    },
  };
  return provider;
}
