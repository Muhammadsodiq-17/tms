import { describe, expect, it } from "vitest";
import { appMessages } from "@/lib/i18n/app-messages";
import { minorToInput, pickLabels } from "./calculator-ui";
import { CURRENCIES, tryParseMinor } from "./money";

describe("minorToInput", () => {
  it.each(CURRENCIES)("reads back exactly through tryParseMinor in %s", (currency) => {
    for (const minor of [0n, 1n, 5n, 99n, 100n, 150_000n, 123_456_789n]) {
      expect(tryParseMinor(minorToInput(minor, currency), currency), `${minor}`).toBe(minor);
    }
  });
});

describe("pickLabels", () => {
  it("keeps only the requested prefixes", () => {
    const labels = pickLabels(appMessages.en, ["calculator."]);
    expect(Object.keys(labels).length).toBeGreaterThan(0);
    expect(Object.keys(labels).every((key) => key.startsWith("calculator."))).toBe(true);
    expect(labels["common.save"]).toBeUndefined();
    expect(pickLabels(appMessages.en, ["calculator.", "common."])["common.save"]).toBe(appMessages.en["common.save"]);
  });
});