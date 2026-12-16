import { getEnv } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { getRedis } from "@/lib/redis";
import { createRedisKv } from "@/server/kv";
import { createPrismaRepos } from "@/server/prisma-repos";
import { createPrismaTelegramPhoneRepo } from "./phones";
import { BOT_LIMIT, createRedisLimiter } from "@/server/notifications/rate-limit";
import { getOrdersDeps } from "@/server/orders/deps";
import { changeStatus } from "@/server/orders/service";
import type { TelegramDeps } from "./ports";
import { createPrismaTelegramRepo } from "./prisma-repo";
import { createTelegramProvider } from "./provider";
import { createPrismaWebhookLog } from "@/server/integrations/webhook-log";

let cached: TelegramDeps | undefined;

export function getTelegramDeps(): TelegramDeps {
  if (cached !== undefined) return cached;
  const base = getOrdersDeps();
  cached = {
    sessions: base.sessions,
    users: base.users,
    engine: base.engine,
    now: base.now,
    get appUrl() {
      return base.appUrl;
    },
    orders: base.orders,
    drivers: base.drivers,
    repo: createPrismaTelegramRepo(prisma),
    login:
      getEnv().OTP_CHANNEL === "telegram"
        ? {
            phones: createPrismaTelegramPhoneRepo(prisma),
            users: createPrismaRepos(prisma).users,
            kv: createRedisKv(getRedis),
            secret: getEnv().SESSION_SECRET,
          }
        : undefined,
    webhooks: createPrismaWebhookLog(prisma),
    telegram: createTelegramProvider(getEnv().TELEGRAM_PROVIDER),
    limiter: createRedisLimiter(getRedis, "rate:tgbot", BOT_LIMIT, 60_000),
    async moveStatus(actor, orderId, target) {
      await changeStatus(
        base,
        { companyId: actor.companyId, userId: actor.userId, role: "DRIVER", driverId: actor.driverId },
        orderId,
        target,
        { note: null },
      );
    },
  };
  return cached;
}