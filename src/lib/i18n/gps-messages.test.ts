import { describe, expect, it } from "vitest";
import { gpsMessages } from "./gps-messages";

describe("GPS messages", () => {
  it("has the same non-empty keys in every locale", () => {
    const keys = Object.keys(gpsMessages.uz).sort();
    for (const locale of Object.values(gpsMessages)) {
      expect(Object.keys(locale).sort()).toEqual(keys);
      expect(Object.values(locale).every((value) => value.length > 0)).toBe(true);
    }
  });
});