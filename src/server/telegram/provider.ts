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

/**
 * TELEGRAM_PROVIDER = "stub" (default). "live" is not implemented: it needs the provider documentation.
 * Until then sends fail and the webhook stays closed.
 */
export function createTelegramProvider(mode: string | undefined): TelegramProvider {
  if (mode !== "live") return createStubTelegramProvider();
  return {
    name: "live",
    async send() {
      throw new Error("LIVE_TELEGRAM_NOT_IMPLEMENTED");
    },
    verifyWebhook: () => false,
    parseUpdate: () => null,
  };
}
