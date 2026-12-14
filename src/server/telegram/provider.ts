import { selectProvider } from "@/server/integrations/registry";
import { createLiveTelegramProvider } from "./live";
import { createStubTelegramProvider } from "./stub";

export interface IncomingMessage {
  chatId: string;
  text: string;
}

export interface TelegramProvider {
  readonly name: "stub" | "live";
  /** Throws when the message could not be sent. */
  send(chatId: string, text: string): Promise<void>;
  /** True only for requests that really come from the provider. */
  verifyWebhook(request: Request): boolean;
  /** Null for anything that is not a text message. */
  parseUpdate(body: unknown): IncomingMessage | null;
}

/** TELEGRAM_PROVIDER = "stub" (default) or "live". Without secrets, live stays closed. */
export function createTelegramProvider(mode: string | undefined): TelegramProvider {
  return selectProvider<TelegramProvider>(mode, {
    stub: () => createStubTelegramProvider(),
    live: () =>
      createLiveTelegramProvider({
        token: process.env.TELEGRAM_BOT_TOKEN,
        webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET,
      }),
  });
}