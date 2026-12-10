import { describe, expect, it } from "vitest";
import { reportMessages } from "./report-messages";

describe("report messages", () => {
  it("has the same non-empty keys in every locale", () => {
    const keys = Object.keys(reportMessages.uz).sort();
    for (const locale of Object.values(reportMessages)) {
      expect(Object.keys(locale).sort()).toEqual(keys);
      expect(Object.values(locale).every((value) => value.length > 0)).toBe(true);
    }
  });
});