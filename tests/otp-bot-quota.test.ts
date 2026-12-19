import { describe, expect, it } from "vitest";
import {
  OTP_BOT_PHONE_POLICY,
  OTP_REQUEST_PHONE_POLICY,
  checkBotOtpPhone,
  checkOtpPhone,
} from "@/server/auth/rate-limit";
import { createTestWorld } from "./helpers/memory";

const PHONE = "+998901234567";
const OTHER = "+998911234567";

describe("bot code quota", () => {
  it("is higher than the web quota, which stays at 3 per 10 minutes", () => {
    expect(OTP_REQUEST_PHONE_POLICY).toEqual({ limit: 3, windowSeconds: 600 });
    expect(OTP_BOT_PHONE_POLICY.limit).toBeGreaterThan(OTP_REQUEST_PHONE_POLICY.limit);
  });

  it("allows exactly its own limit per phone, then denies with a retry time", async () => {
    const { kv } = createTestWorld().deps;
    for (let call = 1; call <= OTP_BOT_PHONE_POLICY.limit; call += 1) {
      expect((await checkBotOtpPhone(kv, PHONE)).allowed, `request ${call}`).toBe(true);
    }
    const denied = await checkBotOtpPhone(kv, PHONE);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("counts every phone on its own", async () => {
    const { kv } = createTestWorld().deps;
    for (let call = 0; call < OTP_BOT_PHONE_POLICY.limit; call += 1) await checkBotOtpPhone(kv, PHONE);
    expect((await checkBotOtpPhone(kv, PHONE)).allowed).toBe(false);
    expect((await checkBotOtpPhone(kv, OTHER)).allowed).toBe(true);
  });

  it("does not use up the web quota", async () => {
    const { kv } = createTestWorld().deps;
    for (let call = 0; call < OTP_BOT_PHONE_POLICY.limit; call += 1) await checkBotOtpPhone(kv, PHONE);
    expect((await checkOtpPhone(kv, PHONE)).allowed).toBe(true);
  });

  it("is not used up by the web quota either", async () => {
    const { kv } = createTestWorld().deps;
    for (let call = 0; call < OTP_REQUEST_PHONE_POLICY.limit; call += 1) await checkOtpPhone(kv, PHONE);
    expect((await checkOtpPhone(kv, PHONE)).allowed).toBe(false);
    expect((await checkBotOtpPhone(kv, PHONE)).allowed).toBe(true);
  });
});