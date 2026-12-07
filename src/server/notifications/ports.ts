import type { NotificationChannel, SmsStatus } from "@prisma/client";
import type { GuardDeps } from "@/server/auth/guards";
import type { RateLimiter } from "@/server/gps/rate-limit";
import type { PushProvider } from "@/server/push/provider";
import type { TelegramProvider } from "@/server/telegram/provider";
import type { PreferenceRow } from "./preferences";
import type { EmailSender, SmsSender } from "./senders";

export const MAX_PUSH_SUBSCRIPTIONS = 10;

export type NotificationData = Record<string, string | number | null>;

export interface NewNotification {
  userId: string;
  type: string;
  title: string;
  body: string;
  data: NotificationData;
  now: Date;
}

export interface NotificationRow {
  id: string;
  type: string;
  title: string;
  body: string;
  data: unknown;
  readAt: Date | null;
  createdAt: Date;
}

export interface NotificationQuery {
  unreadOnly: boolean;
  limit: number;
  before: Date | null;
}

/** The message text is never stored. */
export interface NewSmsLog {
  userId: string | null;
  toPhone: string;
  templateKey: string;
  status: SmsStatus;
  provider: string;
  providerMessageId: string | null;
  errorMessage: string | null;
  sentAt: Date | null;
}

export interface PushTargetRecord {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface NewPushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

// Every method takes companyId first and only touches that company's rows; per-user methods also take userId.
export interface NotificationRepo {
  create(companyId: string, input: NewNotification): Promise<void>;
  list(companyId: string, userId: string, query: NotificationQuery): Promise<NotificationRow[]>;
  unreadCount(companyId: string, userId: string): Promise<number>;
  markRead(companyId: string, userId: string, ids: readonly string[], now: Date): Promise<number>;
  markAllRead(companyId: string, userId: string, now: Date): Promise<number>;
  preferences(companyId: string, userId: string): Promise<PreferenceRow[]>;
  setPreference(companyId: string, userId: string, channel: NotificationChannel, enabled: boolean): Promise<void>;
  logSms(companyId: string, entry: NewSmsLog): Promise<void>;
  pushSubscriptions(companyId: string, userId: string): Promise<PushTargetRecord[]>;
  addPushSubscription(
    companyId: string,
    userId: string,
    input: NewPushSubscription,
    max: number,
  ): Promise<"OK" | "LIMIT">;
  removePushSubscription(companyId: string, userId: string, endpoint: string): Promise<number>;
  removePushSubscriptionById(companyId: string, id: string): Promise<void>;
  /** The linked Telegram chat of this user, or null. */
  telegramChat(companyId: string, userId: string): Promise<string | null>;
}

export interface NotificationDeps extends GuardDeps {
  readonly appUrl: string;
  readonly now: () => Date;
  readonly repo: NotificationRepo;
  readonly sms: SmsSender;
  readonly email: EmailSender;
  readonly push: PushProvider;
  readonly telegram: TelegramProvider;
  readonly limiter: RateLimiter;
}

/** What the fan-out needs. */
export type NotifyDeps = Pick<
  NotificationDeps,
  "users" | "engine" | "repo" | "sms" | "email" | "push" | "telegram" | "limiter" | "now"
>;
