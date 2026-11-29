import { describe, expect, it } from "vitest";
import { createMemoryKv } from "@/server/kv";
import {
  OTP_REQUEST_IP_POLICY,
  OTP_REQUEST_PHONE_POLICY,
  OTP_VERIFY_IP_POLICY,
  checkOtpRequest,
  checkOtpVerify,
  consumeRateLimit,
  ipKey,
} from "./rate-limit";

function setup() {
  const clock = { value: 0 };
  return { clock, kv: createMemoryKv(() => clock.value) };
}

describe("consumeRateLimit", () => {
  it("allows up to the limit then denies with a retry time", async () => {
    const { kv } = setup();
    const policy = { limit: 2, windowSeconds: 60 };
    expect(await consumeRateLimit(kv, "k", policy)).toEqual({ allowed: true, remaining: 1, retryAfterSeconds: 0 });
    expect(await consumeRateLimit(kv, "k", policy)).toMatchObject({ allowed: true, remaining: 0 });
    expect(await consumeRateLimit(kv, "k", policy)).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 60 });
  });

  it("opens a new window after it ends", async () => {
    const { clock, kv } = setup();
    const policy = { limit: 1, windowSeconds: 60 };
    await consumeRateLimit(kv, "k", policy);
    expect((await consumeRateLimit(kv, "k", policy)).allowed).toBe(false);
    clock.value = 60_000;
    expect((await consumeRateLimit(kv, "k", policy)).allowed).toBe(true);
  });
});

describe("OTP request limits", () => {
  it("allows 3 requests per phone in 10 minutes", async () => {
    const { clock, kv } = setup();
    const input = { phone: "+998901234567", ip: "1.1.1.1" };
    for (let index = 0; index < OTP_REQUEST_PHONE_POLICY.limit; index += 1) {
      expect((await checkOtpRequest(kv, input)).allowed).toBe(true);
    }
    const denied = await checkOtpRequest(kv, input);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterSeconds).toBeGreaterThan(0);
    expect(denied.retryAfterSeconds).toBeLessThanOrEqual(OTP_REQUEST_PHONE_POLICY.windowSeconds);
    clock.value = OTP_REQUEST_PHONE_POLICY.windowSeconds * 1000;
    expect((await checkOtpRequest(kv, input)).allowed).toBe(true);
  });

  it("limits one IP across many phones", async () => {
    const { kv } = setup();
    for (let index = 0; index < OTP_REQUEST_IP_POLICY.limit; index += 1) {
      const phone = `+99890000${String(index).padStart(4, "0")}`;
      expect((await checkOtpRequest(kv, { phone, ip: "2.2.2.2" })).allowed).toBe(true);
    }
    expect((await checkOtpRequest(kv, { phone: "+998909999999", ip: "2.2.2.2" })).allowed).toBe(false);
    expect((await checkOtpRequest(kv, { phone: "+998909999999", ip: "3.3.3.3" })).allowed).toBe(true);
  });

  it("keeps phones independent", async () => {
    const { kv } = setup();
    for (let index = 0; index < OTP_REQUEST_PHONE_POLICY.limit + 1; index += 1) {
      await checkOtpRequest(kv, { phone: "+998901111111", ip: `9.9.9.${index}` });
    }
    expect((await checkOtpRequest(kv, { phone: "+998902222222", ip: "8.8.8.8" })).allowed).toBe(true);
  });
});

describe("OTP verify limit", () => {
  it("allows 30 verify calls per IP", async () => {
    const { kv } = setup();
    for (let index = 0; index < OTP_VERIFY_IP_POLICY.limit; index += 1) {
      expect((await checkOtpVerify(kv, { ip: "4.4.4.4" })).allowed).toBe(true);
    }
    expect((await checkOtpVerify(kv, { ip: "4.4.4.4" })).allowed).toBe(false);
    expect((await checkOtpVerify(kv, { ip: "5.5.5.5" })).allowed).toBe(true);
  });
});

describe("ipKey", () => {
  it("hashes the address", () => {
    expect(ipKey("1.2.3.4")).toMatch(/^[0-9a-f]{32}$/);
    expect(ipKey("1.2.3.4")).not.toContain("1.2.3.4");
    expect(ipKey("1.2.3.4")).not.toBe(ipKey("1.2.3.5"));
  });
});