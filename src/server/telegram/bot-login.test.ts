import { describe, expect, it } from "vitest";
import { verifyOtp } from "@/server/auth/otp";
import { OTP_BOT_PHONE_POLICY, checkOtpPhone } from "@/server/auth/rate-limit";
import { createMemoryKv } from "@/server/kv";
import { handleBotMessage, telegramPhone } from "./bot";
import { createLiveTelegramProvider } from "./live";
import { createMemoryTelegramPhoneRepo } from "./phones";
import type { TelegramDeps } from "./ports";
import { createStubTelegramProvider } from "./stub";

const PHONE = "+998901234567";
const SECRET = "x".repeat(32);
const CODE = "ABCDEFGHJK";

function world() {
  const telegram = createStubTelegramProvider();
  const phones = createMemoryTelegramPhoneRepo();
  const kv = createMemoryKv(() => 0);
  const claimed: string[] = [];
  // Only what these paths touch.
  const deps = {
    telegram,
    now: () => new Date(0),
    users: { findById: async () => null },
    repo: {
      linksByChat: async () => [],
      claim: async (_hash: string, chatId: string) => {
        claimed.push(chatId);
        return { ok: true, companyId: "c1", userId: "u1" };
      },
    },
    login: { phones, kv, secret: SECRET, users: { findByPhone: async () => null } },
  } as unknown as TelegramDeps;
  const share = (overrides: { userId?: string | null; chatId?: string; phoneNumber?: string } = {}) =>
    handleBotMessage(deps, {
      chatId: overrides.chatId ?? "7",
      text: "",
      fromId: "7",
      contact: {
        phoneNumber: overrides.phoneNumber ?? "998901234567",
        userId: overrides.userId === undefined ? "7" : overrides.userId,
      },
    });
  return { deps, telegram, phones, kv, claimed, share };
}

describe("telegram sign-in", () => {
  it("normalizes with and without + and rejects anything else", () => {
    expect(telegramPhone("998901234567")).toBe(PHONE);
    expect(telegramPhone(PHONE)).toBe(PHONE);
    for (const bad of ["garbage", "", "376123456", "998123456", "79001234567"]) {
      expect(telegramPhone(bad), bad).toBeNull();
    }
  });

  it("stores the sender's own contact and sends a code that verifies", async () => {
    const { share, telegram, phones, kv } = world();
    await share();
    expect(phones.rows.get(PHONE)).toBe("7");
    const code = /^[0-9]{6}/.exec(telegram.sent.at(-1)?.text ?? "")?.[0] ?? "";
    expect(await verifyOtp(kv, { phone: PHONE, code, secret: SECRET })).toEqual({ ok: true });
  });

  it("rejects foreign and forwarded contacts and stores nothing", async () => {
    const { share, phones } = world();
    await share({ userId: "8" });
    await share({ userId: null });
    await share({ chatId: "9" });
    await share({ phoneNumber: "376123456" });
    expect(phones.rows.size).toBe(0);
  });

  it("throttles per phone on the bot's own, higher quota", async () => {
    const { share, telegram } = world();
    for (let i = 0; i <= OTP_BOT_PHONE_POLICY.limit; i += 1) await share();
    expect(telegram.sent.filter((m) => /^[0-9]{6}/.test(m.text))).toHaveLength(OTP_BOT_PHONE_POLICY.limit);
  });

  it("leaves the web quota untouched", async () => {
    const { share, kv } = world();
    for (let i = 0; i <= OTP_BOT_PHONE_POLICY.limit; i += 1) await share();
    expect((await checkOtpPhone(kv, PHONE)).allowed).toBe(true);
  });

  it("keeps one chat per phone and one phone per chat", async () => {
    const phones = createMemoryTelegramPhoneRepo();
    await phones.save(PHONE, "1", new Date(0));
    await phones.save(PHONE, "2", new Date(0));
    expect([...phones.rows]).toEqual([[PHONE, "2"]]);
    await phones.save("+998907654321", "2", new Date(0));
    expect([...phones.rows]).toEqual([["+998907654321", "2"]]);
  });

  it("asks for the contact on /start and /start login without claiming a code", async () => {
    const { deps, telegram, claimed } = world();
    await handleBotMessage(deps, { chatId: "7", text: "/start" });
    await handleBotMessage(deps, { chatId: "7", text: "/start login" });
    expect(claimed).toEqual([]);
    expect(telegram.sent).toHaveLength(2);
    expect(telegram.sent[1].replyMarkup).toMatchObject({ keyboard: [[{ request_contact: true }]] });
  });

  it("still links with /start CODE and with a plain code", async () => {
    const { deps, claimed } = world();
    await handleBotMessage(deps, { chatId: "7", text: `/start ${CODE}` });
    await handleBotMessage(deps, { chatId: "8", text: CODE });
    expect(claimed).toEqual(["7", "8"]);
  });

  it("parses a private contact update and ignores a group one", () => {
    const live = createLiveTelegramProvider({});
    const update = (type: string) => ({
      message: { chat: { id: 7, type }, from: { id: 7 }, contact: { phone_number: "998901234567", user_id: 7 } },
    });
    expect(live.parseUpdate(update("private"))).toEqual({
      chatId: "7",
      text: "",
      fromId: "7",
      contact: { phoneNumber: "998901234567", userId: "7" },
    });
    expect(live.parseUpdate(update("group"))).toBeNull();
  });
});
