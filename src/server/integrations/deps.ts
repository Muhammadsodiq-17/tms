import { prisma } from "@/lib/prisma";
import { getDeps } from "@/server/deps";
import { checkVapid, vapidFromEnv } from "@/server/push/live";
import { checkTelegram } from "@/server/telegram/live";
import type { IntegrationAdminDeps } from "./handlers";
import { createPrismaWebhookLog } from "./webhook-log";

export function getIntegrationAdminDeps(): IntegrationAdminDeps {
  const app = getDeps();
  return {
    sessions: app.sessions,
    users: app.users,
    get appUrl() {
      return app.appUrl;
    },
    env: () => process.env,
    checks: {
      telegram: () => checkTelegram({ token: process.env.TELEGRAM_BOT_TOKEN }),
      push: async () => checkVapid(vapidFromEnv(process.env)),
    },
    purgeWebhookLogs: () => createPrismaWebhookLog(prisma).purge(new Date()),
  };
}