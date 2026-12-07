import type { NotificationChannel, Role } from "@prisma/client";
import type { AppLocale } from "@/lib/i18n/locales";
import { SESSION_COOKIE } from "@/server/auth/session";
import type { PermissionEngine } from "@/server/permissions/engine";
import type { UserRecord, UserRepo } from "@/server/ports";
import { createStubPushProvider } from "@/server/push/stub";
import { createStubTelegramProvider } from "@/server/telegram/stub";
import type { NewSmsLog, NotificationDeps, NotificationRepo } from "./ports";
import type { PreferenceRow } from "./preferences";
import { createMemoryLimiter } from "./rate-limit";
import { createStubEmailSender, createStubSmsSender } from "./senders";

export const NOW = new Date("2026-12-07T05:00:00.000Z");
export const APP_URL = "http://localhost:3000";

interface StoredNotification {
  id: string;
  companyId: string;
  userId: string;
  type: string;
  title: string;
  body: string;
  data: unknown;
  readAt: Date | null;
  createdAt: Date;
}

interface StoredPreference extends PreferenceRow {
  companyId: string;
  userId: string;
}

interface StoredPush {
  id: string;
  companyId: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export function createNotifyWorld(options: { limit?: number } = {}) {
  const clock = { now: NOW };
  const user = (
    id: string,
    companyId: string,
    role: Role,
    locale: AppLocale,
    extra: Partial<UserRecord> = {},
  ): UserRecord => ({
    id,
    companyId,
    role,
    status: "ACTIVE",
    fullName: id,
    phone: null,
    email: null,
    locale,
    inviteExpiresAt: null,
    ...extra,
  });
  const users: UserRecord[] = [
    user("owner-a", "company-a", "OWNER", "uz", { phone: "+998901000001", email: "owner-a@example.test" }),
    user("manager-a", "company-a", "MANAGER", "ru", { phone: "+998901000002" }),
    user("dispatcher-a", "company-a", "DISPATCHER", "en", { phone: "+998901000003", email: "dispatcher-a@example.test" }),
    user("accountant-a", "company-a", "ACCOUNTANT", "uz"),
    user("driver-a", "company-a", "DRIVER", "uz", { phone: "+998901000004" }),
    user("blocked-a", "company-a", "DISPATCHER", "uz", { status: "BLOCKED", phone: "+998901000005" }),
    user("owner-b", "company-b", "OWNER", "uz", { phone: "+998902000001" }),
  ];

  const notifications: StoredNotification[] = [];
  const smsLogs: Array<NewSmsLog & { companyId: string }> = [];
  const prefs: StoredPreference[] = [];
  const pushSubs: StoredPush[] = [];
  const chats = new Map<string, string>(); // "companyId|userId" -> chatId
  const denied = new Set<string>(); // "ROLE|AREA"

  const repo: NotificationRepo = {
    async create(companyId, input) {
      notifications.push({
        id: `n-${notifications.length + 1}`,
        companyId,
        userId: input.userId,
        type: input.type,
        title: input.title,
        body: input.body,
        data: input.data,
        readAt: null,
        createdAt: new Date(clock.now.getTime() + notifications.length),
      });
    },
    async list(companyId, userId, query) {
      return notifications
        .filter(
          (item) =>
            item.companyId === companyId &&
            item.userId === userId &&
            (!query.unreadOnly || item.readAt === null) &&
            (query.before === null || item.createdAt < query.before),
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, query.limit)
        .map((item) => ({
          id: item.id,
          type: item.type,
          title: item.title,
          body: item.body,
          data: item.data,
          readAt: item.readAt,
          createdAt: item.createdAt,
        }));
    },
    async unreadCount(companyId, userId) {
      return notifications.filter((item) => item.companyId === companyId && item.userId === userId && item.readAt === null)
        .length;
    },
    async markRead(companyId, userId, ids, now) {
      const mine = notifications.filter(
        (item) => item.companyId === companyId && item.userId === userId && item.readAt === null && ids.includes(item.id),
      );
      for (const item of mine) item.readAt = now;
      return mine.length;
    },
    async markAllRead(companyId, userId, now) {
      const mine = notifications.filter(
        (item) => item.companyId === companyId && item.userId === userId && item.readAt === null,
      );
      for (const item of mine) item.readAt = now;
      return mine.length;
    },
    async preferences(companyId, userId) {
      return prefs
        .filter((item) => item.companyId === companyId && item.userId === userId)
        .map((item) => ({ channel: item.channel, enabled: item.enabled }));
    },
    async setPreference(companyId, userId, channel, enabled) {
      const found = prefs.find((item) => item.companyId === companyId && item.userId === userId && item.channel === channel);
      if (found === undefined) prefs.push({ companyId, userId, channel, enabled });
      else found.enabled = enabled;
    },
    async logSms(companyId, entry) {
      smsLogs.push({ ...entry, companyId });
    },
    async pushSubscriptions(companyId, userId) {
      return pushSubs
        .filter((item) => item.companyId === companyId && item.userId === userId)
        .map((item) => ({ id: item.id, endpoint: item.endpoint, p256dh: item.p256dh, auth: item.auth }));
    },
    async addPushSubscription(companyId, userId, input, max) {
      const mine = pushSubs.filter((item) => item.companyId === companyId && item.userId === userId);
      const existing = mine.find((item) => item.endpoint === input.endpoint);
      if (existing !== undefined) {
        existing.p256dh = input.p256dh;
        existing.auth = input.auth;
        return "OK";
      }
      if (mine.length >= max) return "LIMIT";
      pushSubs.push({ id: `p-${pushSubs.length + 1}`, companyId, userId, ...input });
      return "OK";
    },
    async removePushSubscription(companyId, userId, endpoint) {
      const before = pushSubs.length;
      const kept = pushSubs.filter(
        (item) => !(item.companyId === companyId && item.userId === userId && item.endpoint === endpoint),
      );
      pushSubs.splice(0, pushSubs.length, ...kept);
      return before - pushSubs.length;
    },
    async removePushSubscriptionById(companyId, id) {
      const kept = pushSubs.filter((item) => !(item.companyId === companyId && item.id === id));
      pushSubs.splice(0, pushSubs.length, ...kept);
    },
    async telegramChat(companyId, userId) {
      return chats.get(`${companyId}|${userId}`) ?? null;
    },
  };

  const sms = createStubSmsSender();
  const email = createStubEmailSender();
  const push = createStubPushProvider();
  const telegram = createStubTelegramProvider();

  const deps: NotificationDeps = {
    appUrl: APP_URL,
    now: () => clock.now,
    repo,
    sms,
    email,
    push,
    telegram,
    limiter: createMemoryLimiter(options.limit ?? 1000, undefined, () => clock.now.getTime()),
    sessions: {
      create: async (userId) => ({ token: userId, expiresAt: NOW }),
      read: async (token) => (users.some((item) => item.id === token) ? { userId: token } : null),
      destroy: async () => {},
    },
    users: {
      findById: async (id: string) => users.find((item) => item.id === id) ?? null,
      listByCompany: async (companyId: string) => users.filter((item) => item.companyId === companyId),
    } as unknown as UserRepo,
    engine: {
      can: async (_companyId: string, role: Role, area: string) => !denied.has(`${role}|${area}`),
    } as unknown as PermissionEngine,
  };

  return { deps, users, notifications, smsLogs, prefs, pushSubs, chats, denied, clock, sms, email, push, telegram };
}

export type NotifyWorld = ReturnType<typeof createNotifyWorld>;

export function pref(userId: string, channel: NotificationChannel, enabled: boolean, companyId = "company-a") {
  return { companyId, userId, channel, enabled };
}

export function sessionRequest(userId: string, path: string, init: { method?: string; body?: unknown } = {}): Request {
  return new Request(`${APP_URL}${path}`, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: { cookie: `${SESSION_COOKIE}=${userId}`, origin: APP_URL, "content-type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}
