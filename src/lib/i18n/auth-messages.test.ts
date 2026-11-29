import { describe, expect, it } from "vitest";
import { authMessages, fillTemplate } from "./auth-messages";
import { LOCALES } from "./locales";

function placeholders(text: string): string {
  return (text.match(/\{\w+\}/g) ?? []).sort().join(",");
}

describe("auth messages", () => {
  const keys = Object.keys(authMessages.uz).sort();

  it("has the same keys in every locale", () => {
    for (const locale of LOCALES) {
      expect(Object.keys(authMessages[locale]).sort()).toEqual(keys);
    }
  });

  it("has no empty text and the same placeholders everywhere", () => {
    for (const key of keys) {
      const reference = (authMessages.uz as Readonly<Record<string, string>>)[key] ?? "";
      for (const locale of LOCALES) {
        const value = (authMessages[locale] as Readonly<Record<string, string>>)[key] ?? "";
        expect(value, `${locale}:${key}`).not.toBe("");
        expect(placeholders(value), `${locale}:${key}`).toBe(placeholders(reference));
      }
    }
  });

  it("covers every error code the API can return to the login form", () => {
    for (const code of [
      "OTP_EXPIRED",
      "OTP_INVALID",
      "OTP_LOCKED",
      "RATE_LIMITED",
      "USER_BLOCKED",
      "INVITE_EXPIRED",
      "INVITE_INVALID",
      "PHONE_IN_USE",
      "SMS_UNAVAILABLE",
      "SIGNUP_TICKET_INVALID",
      "VALIDATION_FAILED",
      "GENERIC",
      "NETWORK",
    ]) {
      expect(keys).toContain(`error.${code}`);
    }
  });
});

describe("fillTemplate", () => {
  it("fills known placeholders and keeps unknown ones", () => {
    expect(fillTemplate("a {x} b {y}", { x: 1 })).toBe("a 1 b {y}");
    expect(fillTemplate("plain")).toBe("plain");
  });
});