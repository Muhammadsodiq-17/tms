import { selectProvider } from "@/server/integrations/registry";
import { createLiveTelegramProvider } from "./live";
import { createStubTelegramProvider } from "./stub";

export interface IncomingContact {
  phoneNumber: string;
  /** Telegram user id of the contact's owner, when Telegram sends one. */
  userId: string | null;
}

export interface IncomingMessage {
  chatId: string;
  /** Empty for a contact message. */
  text: string;
  /** Sender and contact are set only for contact messages. */
  fromId?: string;
  contact?: IncomingContact;
}

export interface SendOptions {
  replyMarkup?: object;
}

export interface TelegramProvider {
  readonly name: "stub" | "live";
  /** Throws when the message could not be sent. */
  send(chatId: string, text: string, options?: SendOptions): Promise<void>;
  /** True only for requests that really come from the provider. */
  verifyWebhook(request: Request): boolean;
  /** Null for anything that is neither a text nor a contact message. */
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
