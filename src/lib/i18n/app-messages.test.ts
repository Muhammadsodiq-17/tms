import { describe, expect, it } from "vitest";
import { appMessages } from "./app-messages";
import { LOCALES } from "./locales";

function placeholders(text: string): string {
  return (text.match(/\{\w+\}/g) ?? []).sort().join(",");
}

describe("app messages", () => {
  const keys = Object.keys(appMessages.uz).sort();

  it("has the same keys in every locale", () => {
    for (const locale of LOCALES) {
      expect(Object.keys(appMessages[locale]).sort()).toEqual(keys);
    }
  });

  it("has no empty text and the same placeholders everywhere", () => {
    for (const key of keys) {
      const reference = (appMessages.uz as Readonly<Record<string, string>>)[key] ?? "";
      for (const locale of LOCALES) {
        const value = (appMessages[locale] as Readonly<Record<string, string>>)[key] ?? "";
        expect(value, `${locale}:${key}`).not.toBe("");
        expect(placeholders(value), `${locale}:${key}`).toBe(placeholders(reference));
      }
    }
  });

  it("covers every API error code the directory routes can return", () => {
    for (const code of [
      "PLAN_LIMIT_REACHED",
      "SUBSCRIPTION_EXPIRED",
      "NO_SUBSCRIPTION",
      "PLATE_IN_USE",
      "GPS_DEVICE_IN_USE",
      "TIN_IN_USE",
      "PHONE_IN_USE",
      "USER_ALREADY_LINKED",
      "USER_NOT_DRIVER",
      "USER_NOT_FOUND",
      "KIND_NOT_FOUND",
      "KIND_INACTIVE",
      "FORBIDDEN",
      "UNAUTHENTICATED",
      "NOT_FOUND",
      "IN_USE",
      "VALIDATION_FAILED",
      "GENERIC",
      "NETWORK",
    ]) {
      expect(keys, code).toContain(`apiError.${code}`);
    }
  });

  it("has a label for every order status", () => {
    for (const status of ["NEW", "ASSIGNED", "LOADING", "IN_TRANSIT", "DELIVERED", "INVOICED", "PAID", "CANCELLED"]) {
      expect(keys).toContain(`orderStatus.${status}`);
    }
  });
});