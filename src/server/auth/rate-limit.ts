import { createHash } from "node:crypto";
import type { KeyValueStore } from "@/server/kv";

export interface RateLimitPolicy {
  readonly limit: number;
  readonly windowSeconds: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export const OTP_REQUEST_PHONE_POLICY: RateLimitPolicy = { limit: 3, windowSeconds: 600 };
/** Own counter for the Telegram bot. Only the owner of the phone can get here: the bot accepts nothing but the sender's own contact. */
export const OTP_BOT_PHONE_POLICY: RateLimitPolicy = { limit: 10, windowSeconds: 600 };
export const OTP_REQUEST_IP_POLICY: RateLimitPolicy = { limit: 10, windowSeconds: 600 };
export const OTP_VERIFY_IP_POLICY: RateLimitPolicy = { limit: 30, windowSeconds: 600 };

/** IPs are stored hashed, never raw. */
export function ipKey(ip: string): string {
  return createHash("sha256").update(ip).digest("hex").slice(0, 32);
}

export async function consumeRateLimit(
  kv: KeyValueStore,
  key: string,
  policy: RateLimitPolicy,
): Promise<RateLimitResult> {
  const count = await kv.incr(key, policy.windowSeconds);
  if (count > policy.limit) {
    const ttl = await kv.ttl(key);
    return { allowed: false, remaining: 0, retryAfterSeconds: ttl > 0 ? ttl : policy.windowSeconds };
  }
  return { allowed: true, remaining: policy.limit - count, retryAfterSeconds: 0 };
}

/** The per-phone part of a web code request. */
export function checkOtpPhone(kv: KeyValueStore, phone: string): Promise<RateLimitResult> {
  return consumeRateLimit(kv, `rl:otp-request:phone:${phone}`, OTP_REQUEST_PHONE_POLICY);
}

/** The Telegram bot has no client IP, so it is limited per phone only, on its own counter: it never uses up the web quota. */
export function checkBotOtpPhone(kv: KeyValueStore, phone: string): Promise<RateLimitResult> {
  return consumeRateLimit(kv, `rl:otp-request:bot:${phone}`, OTP_BOT_PHONE_POLICY);
}

/** Per phone first, then per IP. Returns the first denial. */
export async function checkOtpRequest(
  kv: KeyValueStore,
  input: { phone: string; ip: string },
): Promise<RateLimitResult> {
  const byPhone = await checkOtpPhone(kv, input.phone);
  if (!byPhone.allowed) return byPhone;
  return consumeRateLimit(kv, `rl:otp-request:ip:${ipKey(input.ip)}`, OTP_REQUEST_IP_POLICY);
}

export async function checkOtpVerify(kv: KeyValueStore, input: { ip: string }): Promise<RateLimitResult> {
  return consumeRateLimit(kv, `rl:otp-verify:ip:${ipKey(input.ip)}`, OTP_VERIFY_IP_POLICY);
}