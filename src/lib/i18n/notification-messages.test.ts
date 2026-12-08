import { describe, expect, it } from "vitest";
import { notificationMessages } from "./notification-messages";

describe("notification messages", () => {
  it("has the same non-empty keys in every locale", () => {
    const keys = Object.keys(notificationMessages.uz).sort();
    for (const locale of Object.values(notificationMessages)) {
      expect(Object.keys(locale).sort()).toEqual(keys);
      expect(Object.values(locale).every((value) => value.length > 0)).toBe(true);
    }
  });
});