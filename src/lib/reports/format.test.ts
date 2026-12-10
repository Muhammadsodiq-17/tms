import { describe, expect, it } from "vitest";
import { fillTemplate, formatBps, formatJsonMoney } from "./format";

const NBSP = "\u00A0";

describe("formatJsonMoney", () => {
  it("formats exactly, also beyond 2^53", () => {
    expect(formatJsonMoney("150000", "UZS", "uz")).toBe(`1${NBSP}500${NBSP}so'm`);
    expect(formatJsonMoney("-12345", "USD", "en")).toBe(`-123.45${NBSP}$`);
    expect(formatJsonMoney("900719925474099312345", "UZS", "en")).toBe(`9,007,199,254,740,993,123.45${NBSP}UZS`);
    expect(formatJsonMoney("0", "USD", "ru")).toBe(`0${NBSP}$`);
  });

  it("shows a dash for a broken value", () => {
    expect(formatJsonMoney("abc", "USD", "en")).toBe("—");
    expect(formatJsonMoney("1.5", "USD", "en")).toBe("—");
  });
});

describe("formatBps", () => {
  it("formats with the locale's decimal separator", () => {
    expect(formatBps(7512, "uz")).toBe("75,12%");
    expect(formatBps(7512, "ru")).toBe("75,12%");
    expect(formatBps(7512, "en")).toBe("75.12%");
    expect(formatBps(10_000, "ru")).toBe("100,00%");
    expect(formatBps(0, "en")).toBe("0.00%");
  });

  it("handles negatives and small values", () => {
    expect(formatBps(-5, "en")).toBe("-0.05%");
    expect(formatBps(-12_345, "uz")).toBe("-123,45%");
    expect(formatBps(5, "en")).toBe("0.05%");
  });

  it("shows a dash without a margin", () => {
    expect(formatBps(null, "en")).toBe("—");
    expect(formatBps(Number.NaN, "en")).toBe("—");
  });
});

describe("fillTemplate", () => {
  it("fills known placeholders and leaves unknown ones", () => {
    expect(fillTemplate("Shown in {currency}", { currency: "UZS" })).toBe("Shown in UZS");
    expect(fillTemplate("{a} and {b}", { a: "1" })).toBe("1 and {b}");
  });
});