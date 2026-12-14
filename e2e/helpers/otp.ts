import type { Redis } from "ioredis";
import config from "../../playwright.config";
import { OTP_TTL_SECONDS, hashOtp, otpAttemptsKey, otpCodeKey } from "../../src/server/auth/otp";

export const KNOWN_OTP = "424242";

/** The secret the e2e web server was started with, read from playwright.config.ts. It is never printed. */
function serverSecret(): string {
  const web = config.webServer;
  const servers = web === undefined ? [] : Array.isArray(web) ? web : [web];
  for (const server of servers) {
    const value = server.env?.SESSION_SECRET;
    if (typeof value === "string" && value !== "") return value;
  }
  throw new Error("playwright.config.ts does not pass SESSION_SECRET to the web server: cannot prepare the e2e OTP");
}

/**
 * The stub SMS provider only prints the random code to the server console, so a test cannot read it.
 * After the real request-otp call, this replaces the stored hash with the hash of a known code; the
 * server still verifies it through its normal verify-otp path.
 */
export async function plantKnownOtp(store: Redis, phone: string): Promise<string> {
  await store.del(otpAttemptsKey(phone));
  await store.set(otpCodeKey(phone), hashOtp(serverSecret(), phone, KNOWN_OTP), "EX", OTP_TTL_SECONDS);
  return KNOWN_OTP;
}