import { getEnv } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { getRedis } from "@/lib/redis";
import { getOrdersDeps } from "@/server/orders/deps";
import { createPushProvider } from "@/server/push/provider";
import { createTelegramProvider } from "@/server/telegram/provider";
import type { AnyEvent } from "./events";
import type { NotificationDeps } from "./ports";
import { createPrismaNotificationRepo } from "./prisma-repo";
import { createRedisLimiter, NOTIFY_LIMIT, NOTIFY_WINDOW_MS } from "./rate-limit";
import { createEmailSender, createSmsSender } from "./senders";
import { dispatchEvent } from "./service";

let cached: NotificationDeps | undefined;

export function getNotificationDeps(): NotificationDeps {
  if (cached !== undefined) return cached;
  const base = getOrdersDeps();
  const env = getEnv();
  cached = {
    sessions: base.sessions,
    users: base.users,
    engine: base.engine,
    now: base.now,
    get appUrl() {
      return base.appUrl;
    },
    repo: createPrismaNotificationRepo(prisma),
    sms: createSmsSender(env.SMS_PROVIDER),
    email: createEmailSender(env.EMAIL_PROVIDER),
    push: createPushProvider(),
    telegram: createTelegramProvider(env.TELEGRAM_PROVIDER),
    limiter: createRedisLimiter(getRedis, "rate:notify", NOTIFY_LIMIT, NOTIFY_WINDOW_MS),
  };
  return cached;
}

/** The entry point other modules call. */
export function notifyEvent(event: AnyEvent) {
  return dispatchEvent(getNotificationDeps(), event);
}
