import { describe, expect, it } from "vitest";
import { parseEnv } from "@/lib/env";
import { createMemoryTelegramPhoneRepo } from "@/server/telegram/phones";
import { createStubTelegramProvider } from "@/server/telegram/stub";
import { bodyOf, createTestWorld, jsonRequest } from "../../../tests/helpers/memory";
import { handleRequestOtp } from "./handlers";
import { createTelegramOtpSender } from "./otp-sender";

const PHONE = "+998901234567";

async function request(setup: "unknown" | "unlinked" | "shared" | "linked" | "failing") {
  const world = createTestWorld();
  const telegram = createStubTelegramProvider();
  const phones = createMemoryTelegramPhoneRepo();
  if (setup === "unlinked" || setup === "linked") {
    const { companyId, ownerId } = world.addCompany("Namuna", PHONE);
    if (setup === "linked") phones.links.set(`${companyId}:${ownerId}`, "5");
  }
  if (setup === "shared" || setup === "failing") await phones.save(PHONE, "7", new Date(0));
  telegram.fail = setup === "failing";
  const otp = createTelegramOtpSender({ phones, telegram, users: world.deps.users, botUsername: "test_bot" });
  const response = await handleRequestOtp(
    jsonRequest("POST", "/api/auth/request-otp", { body: { phone: PHONE } }),
    { ...world.deps, otp },
  );
  return { status: response.status, body: await bodyOf(response), sent: telegram.sent.map((m) => m.chatId) };
}

describe("telegram OTP channel", () => {
  it("answers identically whatever it finds", async () => {
    const cases = await Promise.all(
      (["unknown", "unlinked", "shared", "linked", "failing"] as const).map((setup) => request(setup)),
    );
    for (const result of cases) {
      expect(result.status).toBe(200);
      expect(result.body).toEqual({ ok: true, expiresInSeconds: 300, botUrl: "https://t.me/test_bot?start=login" });
    }
    expect(cases.map((result) => result.sent)).toEqual([[], [], ["7"], ["5"], []]);
  });
});

describe("OTP_CHANNEL env", () => {
  const base = {
    DATABASE_URL: "postgresql://u:p@localhost:5432/db",
    REDIS_URL: "redis://localhost:6379",
    APP_URL: "http://localhost:3000",
    SESSION_SECRET: "x".repeat(32),
  };
  const telegram = { ...base, OTP_CHANNEL: "telegram", TELEGRAM_BOT_USERNAME: "test_bot" };

  it("defaults to sms", () => {
    expect(parseEnv(base).OTP_CHANNEL).toBe("sms");
  });

  it("needs a bot username, and the live provider in production", () => {
    expect(() => parseEnv({ ...base, OTP_CHANNEL: "telegram" })).toThrow("TELEGRAM_BOT_USERNAME");
    expect(parseEnv(telegram).OTP_CHANNEL).toBe("telegram");
    expect(() => parseEnv({ ...telegram, NODE_ENV: "production" })).toThrow("TELEGRAM_PROVIDER");
  });
});
