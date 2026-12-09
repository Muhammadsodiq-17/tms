import { describe, expect, it } from "vitest";
import { currencyMessages } from "./currency-messages";

describe("currency messages", () => {
  it("has the same non-empty keys in every locale", () => {
    const keys = Object.keys(currencyMessages.uz).sort();
    for (const locale of Object.values(currencyMessages)) {
      expect(Object.keys(locale).sort()).toEqual(keys);
      expect(Object.values(locale).every((value) => value.length > 0)).toBe(true);
    }
  });
});