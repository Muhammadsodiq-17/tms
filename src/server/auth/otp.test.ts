import { describe, expect, it } from "vitest";
import { createMemoryKv } from "@/server/kv";
import {
  OTP_MAX_ATTEMPTS,
  OTP_TTL_SECONDS,
  generateOtpCode,
  hashOtp,
  issueOtp,
  otpCodeKey,
  verifyOtp,
} from "./otp";

const secret = "s".repeat(32);
const phone = "+998901234567";

function setup() {
  const clock = { value: 1_000_000 };
  const kv = createMemoryKv(() => clock.value);
  return { clock, kv };
}

describe("generateOtpCode", () => {
  it("always returns six digits", () => {
    for (let index = 0; index < 200; index += 1) {
      expect(generateOtpCode()).toMatch(/^[0-9]{6}$/);
    }
  });
});

describe("issueOtp and verifyOtp", () => {
  it("stores only a keyed hash of the code", async () => {
    const { kv } = setup();
    const code = await issueOtp(kv, { phone, secret, generate: () => "123456" });
    expect(code).toBe("123456");
    const stored = await kv.get(otpCodeKey(phone));
    expect(stored).toBe(hashOtp(secret, phone, "123456"));
    expect(stored).not.toContain("123456");
    expect(hashOtp("other-secret".padEnd(32, "x"), phone, "123456")).not.toBe(stored);
  });

  it("accepts the right code once", async () => {
    const { kv } = setup();
    await issueOtp(kv, { phone, secret, generate: () => "123456" });
    expect(await verifyOtp(kv, { phone, code: "123456", secret })).toEqual({ ok: true });
    expect(await verifyOtp(kv, { phone, code: "123456", secret })).toMatchObject({ ok: false, reason: "NOT_FOUND" });
  });

  it("counts down the attempts left on wrong codes", async () => {
    const { kv } = setup();
    await issueOtp(kv, { phone, secret, generate: () => "123456" });
    const first = await verifyOtp(kv, { phone, code: "000000", secret });
    const second = await verifyOtp(kv, { phone, code: "000001", secret });
    expect(first).toEqual({ ok: false, reason: "INVALID", attemptsLeft: OTP_MAX_ATTEMPTS - 1 });
    expect(second).toEqual({ ok: false, reason: "INVALID", attemptsLeft: OTP_MAX_ATTEMPTS - 2 });
  });

  it("locks the code after 5 wrong attempts, even for the right code", async () => {
    const { kv } = setup();
    await issueOtp(kv, { phone, secret, generate: () => "123456" });
    for (let attempt = 1; attempt < OTP_MAX_ATTEMPTS; attempt += 1) {
      expect(await verifyOtp(kv, { phone, code: "000000", secret })).toMatchObject({ reason: "INVALID" });
    }
    expect(await verifyOtp(kv, { phone, code: "000000", secret })).toMatchObject({ ok: false, reason: "LOCKED" });
    expect(await verifyOtp(kv, { phone, code: "123456", secret })).toMatchObject({ ok: false, reason: "NOT_FOUND" });
  });

  it("expires after 5 minutes", async () => {
    const { clock, kv } = setup();
    await issueOtp(kv, { phone, secret, generate: () => "123456" });
    clock.value += OTP_TTL_SECONDS * 1000 - 1;
    expect(await verifyOtp(kv, { phone, code: "123456", secret })).toEqual({ ok: true });

    await issueOtp(kv, { phone, secret, generate: () => "654321" });
    clock.value += OTP_TTL_SECONDS * 1000;
    expect(await verifyOtp(kv, { phone, code: "654321", secret })).toMatchObject({ reason: "NOT_FOUND" });
  });

  it("a new code replaces the old one and resets the attempts", async () => {
    const { kv } = setup();
    await issueOtp(kv, { phone, secret, generate: () => "111111" });
    await verifyOtp(kv, { phone, code: "000000", secret });
    await verifyOtp(kv, { phone, code: "000000", secret });
    await issueOtp(kv, { phone, secret, generate: () => "222222" });
    expect(await verifyOtp(kv, { phone, code: "111111", secret })).toEqual({
      ok: false,
      reason: "INVALID",
      attemptsLeft: OTP_MAX_ATTEMPTS - 1,
    });
    expect(await verifyOtp(kv, { phone, code: "222222", secret })).toEqual({ ok: true });
  });

  it("does not accept a code issued for another phone", async () => {
    const { kv } = setup();
    await issueOtp(kv, { phone, secret, generate: () => "123456" });
    expect(await verifyOtp(kv, { phone: "+998901111111", code: "123456", secret })).toMatchObject({
      reason: "NOT_FOUND",
    });
  });
});