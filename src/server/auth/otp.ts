import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import type { KeyValueStore } from "@/server/kv";

export const OTP_TTL_SECONDS = 300;
export const OTP_MAX_ATTEMPTS = 5;

export const otpCodeKey = (phone: string): string => `otp:code:${phone}`;
export const otpAttemptsKey = (phone: string): string => `otp:attempts:${phone}`;

export type OtpVerifyResult =
  | { ok: true }
  | { ok: false; reason: "NOT_FOUND" | "INVALID" | "LOCKED"; attemptsLeft: number };

export function generateOtpCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

/** HMAC keyed with a server secret, so a leaked Redis dump cannot be brute-forced offline. */
export function hashOtp(secret: string, phone: string, code: string): string {
  return createHmac("sha256", secret).update(`otp:${phone}:${code}`).digest("hex");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export interface IssueOtpInput {
  phone: string;
  secret: string;
  generate?: () => string;
}

/** Stores a new hashed code (replacing any earlier one) and returns the plain code for the SMS. */
export async function issueOtp(kv: KeyValueStore, input: IssueOtpInput): Promise<string> {
  const code = (input.generate ?? generateOtpCode)();
  await kv.del(otpAttemptsKey(input.phone));
  await kv.set(otpCodeKey(input.phone), hashOtp(input.secret, input.phone, code), OTP_TTL_SECONDS);
  return code;
}

export interface VerifyOtpInput {
  phone: string;
  code: string;
  secret: string;
}

/** A code works once, for 5 minutes, and dies after 5 wrong guesses. */
export async function verifyOtp(kv: KeyValueStore, input: VerifyOtpInput): Promise<OtpVerifyResult> {
  const stored = await kv.get(otpCodeKey(input.phone));
  if (stored === null) return { ok: false, reason: "NOT_FOUND", attemptsLeft: 0 };

  const attempts = await kv.incr(otpAttemptsKey(input.phone), OTP_TTL_SECONDS);
  if (attempts > OTP_MAX_ATTEMPTS) {
    await kv.del(otpCodeKey(input.phone));
    return { ok: false, reason: "LOCKED", attemptsLeft: 0 };
  }

  if (safeEqual(stored, hashOtp(input.secret, input.phone, input.code))) {
    await kv.del(otpCodeKey(input.phone), otpAttemptsKey(input.phone));
    return { ok: true };
  }

  const attemptsLeft = OTP_MAX_ATTEMPTS - attempts;
  if (attemptsLeft === 0) {
    await kv.del(otpCodeKey(input.phone));
    return { ok: false, reason: "LOCKED", attemptsLeft: 0 };
  }
  return { ok: false, reason: "INVALID", attemptsLeft };
}