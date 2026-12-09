import { describe, expect, it } from "vitest";
import { ApiError } from "@/server/http";
import { foreignCurrencies, MAX_RATE_SCALED, parseRateInput } from "./rates";

describe("rate input", () => {
  it("stores 1 USD = 12650.5 UZS as a scaled integer", () => {
    expect(parseRateInput("12650.5", "USD", "UZS")).toBe(12_650_500_000n);
    expect(parseRateInput("12650,5", "USD", "UZS")).toBe(12_650_500_000n);
    expect(parseRateInput("0.000001", "RUB", "USD")).toBe(1n);
  });

  it("lists the foreign currencies of a base", () => {
    expect(foreignCurrencies("UZS")).toEqual(["USD", "EUR", "RUB"]);
    expect(foreignCurrencies("USD")).toEqual(["UZS", "EUR", "RUB"]);
  });

  it("refuses a rate for the base currency itself", () => {
    expect(() => parseRateInput("1", "UZS", "UZS")).toThrow(ApiError);
  });

  it.each(["", "0", "0.000000", "-5", "abc", "1.1234567", "1,234.5"])("refuses %j", (input) => {
    expect(() => parseRateInput(input, "USD", "UZS")).toThrow(ApiError);
  });

  it("accepts the cap and refuses anything above it", () => {
    expect(parseRateInput("1000000000", "USD", "UZS")).toBe(MAX_RATE_SCALED);
    expect(() => parseRateInput("1000000000.000001", "USD", "UZS")).toThrow(ApiError);
    expect(() => parseRateInput("99999999999999999999", "USD", "UZS")).toThrow(ApiError);
  });
});