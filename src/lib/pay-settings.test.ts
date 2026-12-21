import { describe, expect, it } from "vitest";
import { buildPaySettingsBody } from "./pay-settings";

describe("buildPaySettingsBody", () => {
  it("turns the typed amounts into minor units of the chosen currency", () => {
    expect(buildPaySettingsBody({ currency: "UZS", base: "1500000", perTrip: "50000" })).toEqual({
      payCurrency: "UZS",
      defaultBasePayMinor: "150000000",
      defaultPerTripPayMinor: "5000000",
    });
  });

  it("reads grouped and decimal input", () => {
    expect(buildPaySettingsBody({ currency: "USD", base: "1 250,50", perTrip: "12.5" })).toEqual({
      payCurrency: "USD",
      defaultBasePayMinor: "125050",
      defaultPerTripPayMinor: "1250",
    });
  });

  it("allows zero", () => {
    expect(buildPaySettingsBody({ currency: "EUR", base: "0", perTrip: "0" })).toEqual({
      payCurrency: "EUR",
      defaultBasePayMinor: "0",
      defaultPerTripPayMinor: "0",
    });
  });

  it.each([
    ["an empty amount", { currency: "UZS", base: "", perTrip: "5" }],
    ["text instead of an amount", { currency: "UZS", base: "abc", perTrip: "5" }],
    ["a negative amount", { currency: "UZS", base: "5", perTrip: "-1" }],
    ["too many decimals", { currency: "USD", base: "1,2345", perTrip: "5" }],
    ["an amount too long for the server", { currency: "UZS", base: "10000000000000000", perTrip: "5" }],
    ["an unknown currency", { currency: "XXX", base: "5", perTrip: "5" }],
  ])("refuses %s", (_label, values) => {
    expect(buildPaySettingsBody(values)).toBeNull();
  });
});