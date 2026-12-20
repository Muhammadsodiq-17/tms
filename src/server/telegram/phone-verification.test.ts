import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { createTelegramOtpSender } from "@/server/auth/otp-sender";
import {
  PHONE_VERIFICATION_MAX_AGE_MS,
  createMemoryTelegramPhoneRepo,
  createPrismaTelegramPhoneRepo,
  isStillVerified,
} from "./phones";
import { createStubTelegramProvider } from "./stub";

const PHONE = "+998901234567";
const SHARED = new Date("2026-01-01T00:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const after = (ms: number): Date => new Date(SHARED.getTime() + ms);

describe("90-day contact check", () => {
  it("is 90 days", () => {
    expect(PHONE_VERIFICATION_MAX_AGE_MS).toBe(90 * DAY_MS);
  });

  it.each([
    ["the day it was shared", 0, true],
    ["exactly 90 days later", 90 * DAY_MS, true],
    ["one millisecond over 90 days", 90 * DAY_MS + 1, false],
    ["a year later", 365 * DAY_MS, false],
    ["a clock that runs behind", -DAY_MS, true],
  ])("%s", (_label, elapsed, fresh) => {
    expect(isStillVerified(SHARED, after(elapsed))).toBe(fresh);
  });

  it("makes no age check without a clock", () => {
    expect(isStillVerified(SHARED, undefined)).toBe(true);
  });
});

describe("memory repo", () => {
  it("returns the chat while the contact is fresh and nothing once it is older than 90 days", async () => {
    const phones = createMemoryTelegramPhoneRepo();
    await phones.save(PHONE, "7", SHARED);
    expect(await phones.chatByPhone(PHONE, after(90 * DAY_MS))).toBe("7");
    expect(await phones.chatByPhone(PHONE, after(90 * DAY_MS + 1))).toBeNull();
  });

  it("counts from the newest share", async () => {
    const phones = createMemoryTelegramPhoneRepo();
    await phones.save(PHONE, "7", SHARED);
    await phones.save(PHONE, "7", after(80 * DAY_MS));
    expect(await phones.chatByPhone(PHONE, after(150 * DAY_MS))).toBe("7");
    expect(await phones.chatByPhone(PHONE, after(171 * DAY_MS))).toBeNull();
  });

  it("forgets the age of a phone that gave up its chat", async () => {
    const phones = createMemoryTelegramPhoneRepo();
    await phones.save(PHONE, "7", SHARED);
    await phones.save("+998907654321", "7", SHARED);
    expect(phones.verified.has(PHONE)).toBe(false);
    expect(await phones.chatByPhone(PHONE, SHARED)).toBeNull();
  });
});

function prismaRepo(row: { chatId: string; verifiedAt: Date } | null) {
  const upsert = vi.fn((args: unknown) => ({ upsert: args }));
  const db = {
    telegramPhone: { findUnique: vi.fn(async () => row), deleteMany: vi.fn(() => "deleteMany"), upsert },
    $transaction: vi.fn(async (operations: unknown[]) => operations),
  } as unknown as PrismaClient;
  return { repo: createPrismaTelegramPhoneRepo(db), upsert };
}

describe("prisma repo", () => {
  it("returns the chat of a fresh contact", async () => {
    const { repo } = prismaRepo({ chatId: "7", verifiedAt: SHARED });
    expect(await repo.chatByPhone(PHONE, after(30 * DAY_MS))).toBe("7");
  });

  it("returns nothing for a contact older than 90 days, and for an unknown phone", async () => {
    expect(await prismaRepo({ chatId: "7", verifiedAt: SHARED }).repo.chatByPhone(PHONE, after(91 * DAY_MS))).toBeNull();
    expect(await prismaRepo(null).repo.chatByPhone(PHONE, SHARED)).toBeNull();
  });

  it("stores the time of the share, so sharing again starts a new 90 days", async () => {
    const { repo, upsert } = prismaRepo(null);
    await repo.save(PHONE, "7", after(100 * DAY_MS));
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ verifiedAt: after(100 * DAY_MS) }),
        update: expect.objectContaining({ verifiedAt: after(100 * DAY_MS) }),
      }),
    );
  });
});

describe("sign-in code delivery", () => {
  it("sends to a fresh contact, stops after 90 days, and resumes once the contact is shared again", async () => {
    let clock = after(0);
    const phones = createMemoryTelegramPhoneRepo();
    const telegram = createStubTelegramProvider();
    const otp = createTelegramOtpSender({
      phones,
      users: { findByPhone: async () => null },
      telegram,
      botUsername: "tms_test_bot",
      now: () => clock,
    });

    await phones.save(PHONE, "7", clock);
    expect(await otp.send(PHONE, "123456")).toEqual({ ok: true });
    expect(telegram.sent).toHaveLength(1);

    clock = after(91 * DAY_MS);
    expect(await otp.send(PHONE, "123456")).toEqual({ ok: true });
    expect(telegram.sent).toHaveLength(1);

    await phones.save(PHONE, "7", clock);
    await otp.send(PHONE, "654321");
    expect(telegram.sent).toHaveLength(2);
  });
});