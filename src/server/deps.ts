import { getEnv } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { getRedis } from "@/lib/redis";
import { createOtpSender, createSmsOtpSender, createTelegramOtpSender, type OtpSender } from "@/server/auth/otp-sender";
import { createSessionStore } from "@/server/auth/session";
import { createPrismaTelegramPhoneRepo } from "@/server/telegram/phones";
import { createTelegramProvider } from "@/server/telegram/provider";
import type { SmsProvider } from "@/server/auth/sms-provider";
import { createStubSmsProvider } from "@/server/auth/sms-stub";
import { createStubEmailProvider } from "@/server/email/stub";
import type { EmailProvider } from "@/server/email/provider";
import { createRedisKv } from "@/server/kv";
import { createPermissionEngine } from "@/server/permissions/engine";
import type { AppDeps } from "@/server/ports";
import { createPrismaRepos } from "@/server/prisma-repos";

let cached: AppDeps | undefined;

/**
 * Composition root. Nothing here touches the environment, Redis or the database until a request
 * needs it, so routes can answer 401 for anonymous callers without any infrastructure.
 * Live SMS and email providers are not written yet: they need the provider documentation.
 */
export function getDeps(): AppDeps {
  if (cached !== undefined) return cached;

  const isProduction = process.env.NODE_ENV === "production";
  const kv = createRedisKv(getRedis);
  const repos = createPrismaRepos(prisma);
  const stubSms = createStubSmsProvider({ isProduction });
  const stubEmail = createStubEmailProvider({ isProduction });

  const sms: SmsProvider = {
    name: "stub",
    async sendOtp(phone, code) {
      if (getEnv().SMS_PROVIDER === "live") return { ok: false, reason: "LIVE_SMS_PROVIDER_NOT_CONFIGURED" };
      return stubSms.sendOtp(phone, code);
    },
  };
  const email: EmailProvider = {
    name: "stub",
    async send(message) {
      if (getEnv().EMAIL_PROVIDER === "live") return { ok: false, reason: "LIVE_EMAIL_PROVIDER_NOT_CONFIGURED" };
      return stubEmail.send(message);
    },
  };

  // Chosen on first use, so building the deps still reads no environment.
  let chosen: OtpSender | undefined;
  const pick = (): OtpSender =>
    (chosen ??= createOtpSender(getEnv().OTP_CHANNEL, {
      sms: () => createSmsOtpSender(sms),
      telegram: () =>
        createTelegramOtpSender({
          phones: createPrismaTelegramPhoneRepo(prisma),
          users: repos.users,
          telegram: createTelegramProvider(getEnv().TELEGRAM_PROVIDER),
          botUsername: getEnv().TELEGRAM_BOT_USERNAME ?? "",
        }),
    }));
  const otp: OtpSender = {
    get name() {
      return pick().name;
    },
    get botUrl() {
      return pick().botUrl;
    },
    send: (phone, code) => pick().send(phone, code),
  };

  cached = {
    kv,
    otp,
    users: repos.users,
    companies: repos.companies,
    permissions: repos.permissions,
    audit: repos.audit,
    sessions: createSessionStore({ kv }),
    engine: createPermissionEngine({ kv, repo: repos.permissions }),
    sms,
    email,
    get secret() {
      return getEnv().SESSION_SECRET;
    },
    get appUrl() {
      return getEnv().APP_URL;
    },
    isProduction,
    now: () => new Date(),
  };
  return cached;
}