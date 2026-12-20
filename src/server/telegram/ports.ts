import type { DriverTarget } from "@/lib/driver/sharing";
import type { DriverActor, DriverDeps } from "@/server/driver/handlers";
import type { RateLimiter } from "@/server/gps/rate-limit";
import type { KeyValueStore } from "@/server/kv";
import type { UserRepo } from "@/server/ports";
import type { TelegramPhoneRepo } from "./phones";
import type { WebhookLog } from "@/server/integrations/webhook-log";
import type { TelegramProvider } from "./provider";

export type ClaimResult =
  | { ok: true; companyId: string; userId: string }
  | { ok: false; reason: "INVALID" | "TAKEN" | "INACTIVE" };

export interface TelegramRepo {
  /** Stores the hash of a fresh one-time code for this user, replacing an older one. */
  saveCode(companyId: string, userId: string, codeHash: string, expiresAt: Date): Promise<void>;
  status(companyId: string, userId: string, now: Date): Promise<{ linked: boolean; pending: boolean }>;
  unlink(companyId: string, userId: string): Promise<number>;
  /**
   * The one lookup without a companyId: the code itself identifies the user. Single use. A code of a company that
   * is blocked or deleted, or of a user who is not ACTIVE, is refused with INACTIVE.
   */
  claim(codeHash: string, chatId: string, now: Date): Promise<ClaimResult>;
  /** The other lookup without a companyId: a webhook only knows the chat. */
  linksByChat(chatId: string): Promise<Array<{ companyId: string; userId: string }>>;
}

export interface BotLoginDeps {
  readonly phones: TelegramPhoneRepo;
  readonly users: Pick<UserRepo, "findByPhone">;
  readonly kv: KeyValueStore;
  readonly secret: string;
}

export interface TelegramDeps extends DriverDeps {
  /** Set only when OTP_CHANNEL=telegram. Without it the bot behaves as before. */
  readonly login?: BotLoginDeps | undefined;
  readonly repo: TelegramRepo;
  readonly telegram: TelegramProvider;
  readonly limiter: RateLimiter;
  /** Idempotency by update_id. Always set in production. */
  readonly webhooks?: WebhookLog;
  /** Goes through the orders module, so the transition rules stay in one place. */
  moveStatus(actor: DriverActor, orderId: string, target: DriverTarget): Promise<void>;
}