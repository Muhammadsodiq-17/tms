import { describe, expect, it } from "vitest";
import {
  CURRENCY_MINOR_DIGITS,
  MoneyError,
  RATE_SCALE,
  applyBps,
  convertBetween,
  convertWithRate,
  divRoundHalfAwayFromZero,
  formatMinor,
  formatMoney,
  formatRate,
  isCurrencyCode,
  minorFromJson,
  minorToJson,
  parseMinor,
  parseRate,
  tryParseMinor,
} from "./money";

const NBSP = "\u00A0";

function codeOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    return error instanceof MoneyError ? error.code : "OTHER_ERROR";
  }
  return "NO_ERROR";
}

describe("constants", () => {
  it("uses 2 minor digits for every supported currency", () => {
    expect(Object.values(CURRENCY_MINOR_DIGITS)).toEqual([2, 2, 2, 2]);
  });

  it("uses a rate scale of 1,000,000", () => {
    expect(RATE_SCALE).toBe(1_000_000n);
  });

  it("recognises currency codes", () => {
    expect(isCurrencyCode("UZS")).toBe(true);
    expect(isCurrencyCode("GBP")).toBe(false);
  });
});

describe("rounding: half away from zero", () => {
  it.each([
    [5n, 2n, 3n],
    [-5n, 2n, -3n],
    [3n, 2n, 2n],
    [-3n, 2n, -2n],
    [4n, 3n, 1n],
    [-4n, 3n, -1n],
    [1n, 3n, 0n],
    [-1n, 3n, 0n],
    [0n, 5n, 0n],
    [10n, 5n, 2n],
  ])("divides %s by %s giving %s", (numerator, denominator, expected) => {
    expect(divRoundHalfAwayFromZero(numerator, denominator)).toBe(expected);
  });

  it("rejects a zero or negative denominator", () => {
    expect(codeOf(() => divRoundHalfAwayFromZero(1n, 0n))).toBe("DIVISION_BY_ZERO");
    expect(codeOf(() => divRoundHalfAwayFromZero(1n, -2n))).toBe("DIVISION_BY_ZERO");
  });
});

describe("formatMinor and formatMoney", () => {
  it("groups thousands and shows the fraction per locale", () => {
    expect(formatMinor(123456789n, "UZS", "en")).toBe("1,234,567.89");
    expect(formatMinor(123456789n, "UZS", "ru")).toBe(`1${NBSP}234${NBSP}567,89`);
    expect(formatMinor(123456789n, "UZS", "uz")).toBe(`1${NBSP}234${NBSP}567,89`);
  });

  it("hides a zero fraction unless asked to always show it", () => {
    expect(formatMinor(150000n, "UZS", "uz")).toBe(`1${NBSP}500`);
    expect(formatMinor(150000n, "UZS", "uz", { fraction: "always" })).toBe(`1${NBSP}500,00`);
    expect(formatMinor(0n, "USD", "en")).toBe("0");
    expect(formatMinor(0n, "USD", "en", { fraction: "always" })).toBe("0.00");
  });

  it("pads small fractions and handles negatives", () => {
    expect(formatMinor(5n, "USD", "en")).toBe("0.05");
    expect(formatMinor(-5n, "USD", "en")).toBe("-0.05");
    expect(formatMinor(-123456n, "USD", "en")).toBe("-1,234.56");
  });

  it("appends a currency label separated by a non-breaking space", () => {
    expect(formatMoney(150000n, "UZS", "uz")).toBe(`1${NBSP}500${NBSP}so'm`);
    expect(formatMoney(150000n, "UZS", "ru")).toBe(`1${NBSP}500${NBSP}сум`);
    expect(formatMoney(150000n, "UZS", "en")).toBe(`1,500${NBSP}UZS`);
    expect(formatMoney(123456n, "USD", "en")).toBe(`1,234.56${NBSP}$`);
    expect(formatMoney(100n, "EUR", "ru")).toBe(`1${NBSP}€`);
    expect(formatMoney(100n, "EUR", "ru", { fraction: "always" })).toBe(`1,00${NBSP}€`);
    expect(formatMoney(100n, "RUB", "uz")).toBe(`1${NBSP}₽`);
  });

  it("formats numbers beyond the safe integer range exactly", () => {
    expect(formatMinor(900719925474099312345n, "UZS", "en")).toBe("9,007,199,254,740,993,123.45");
  });
});

describe("parseMinor", () => {
  it.each([
    ["1 234 567,50", 123456750n],
    ["1,234,567.50", 123456750n],
    ["1.234.567,50", 123456750n],
    ["1234", 123400n],
    ["1,234", 123400n],
    ["1.234", 123400n],
    ["12,5", 1250n],
    ["12.5", 1250n],
    ["0.05", 5n],
    ["0,5", 50n],
    ["-12,5", -1250n],
    ["+7", 700n],
    [`  7${NBSP}000  `, 700000n],
    ["1.234.567", 123456700n],
    ["-0", 0n],
  ])("reads %j as %s minor units", (input, expected) => {
    expect(parseMinor(input, "UZS")).toBe(expected);
  });

  it.each(["", " ", "abc", "1,2345", "1..5", "12.345.67", "0,125", "1.234,567", "--1", "1,5,5", ".5", "5.", "1.2.3,4"])(
    "rejects %j",
    (input) => {
      expect(codeOf(() => parseMinor(input, "USD"))).toBe("INVALID_AMOUNT");
    },
  );

  it("returns null from tryParseMinor instead of throwing", () => {
    expect(tryParseMinor("x", "USD")).toBeNull();
    expect(tryParseMinor("1,5", "USD")).toBe(150n);
  });

  it("round-trips format and parse for every locale", () => {
    const amounts = [0n, 1n, 99n, 100n, 120n, 123000n, 123456789n, -4550n, -100n];
    for (const locale of ["uz", "ru", "en"] as const) {
      for (const amount of amounts) {
        const text = formatMinor(amount, "USD", locale);
        expect(parseMinor(text, "USD")).toBe(amount);
        const always = formatMinor(amount, "USD", locale, { fraction: "always" });
        expect(parseMinor(always, "USD")).toBe(amount);
      }
    }
  });
});

describe("rates", () => {
  it("parses decimal rates into scaled integers", () => {
    expect(parseRate("12650.5")).toBe(12_650_500_000n);
    expect(parseRate("12650,5")).toBe(12_650_500_000n);
    expect(parseRate("160")).toBe(160_000_000n);
    expect(parseRate("0.000001")).toBe(1n);
    expect(parseRate(" 1 ")).toBe(1_000_000n);
  });

  it.each(["", "0", "0.000000", "1.1234567", "-1", "1,234.5", "abc", "1.2.3"])("rejects rate %j", (input) => {
    expect(codeOf(() => parseRate(input))).toBe("INVALID_RATE");
  });

  it("formats scaled rates", () => {
    expect(formatRate(12_650_500_000n)).toBe("12650.50");
    expect(formatRate(160_000_000n)).toBe("160.00");
    expect(formatRate(1n)).toBe("0.000001");
    expect(formatRate(1_234_567n)).toBe("1.234567");
    expect(codeOf(() => formatRate(0n))).toBe("INVALID_RATE");
  });

  it("round-trips parse and format", () => {
    for (const text of ["12650.50", "160.00", "0.000001", "1.234567", "99999.999999"]) {
      expect(formatRate(parseRate(text))).toBe(text);
    }
  });
});

describe("convertWithRate", () => {
  const usdToUzs = 12_650_500_000n; // 1 USD = 12,650.50 UZS

  it("converts 100.00 USD to UZS exactly", () => {
    expect(convertWithRate(10_000n, usdToUzs, "USD", "UZS")).toBe(126_505_000n);
  });

  it("rounds a half minor unit away from zero", () => {
    expect(convertWithRate(1n, usdToUzs, "USD", "UZS")).toBe(12_651n);
    expect(convertWithRate(-1n, usdToUzs, "USD", "UZS")).toBe(-12_651n);
  });

  it("rounds below half down and keeps zero at zero", () => {
    expect(convertWithRate(1n, 1_000_001n, "USD", "UZS")).toBe(1n);
    expect(convertWithRate(0n, usdToUzs, "USD", "UZS")).toBe(0n);
  });

  it("rejects non-positive rates", () => {
    expect(codeOf(() => convertWithRate(1n, 0n, "USD", "UZS"))).toBe("INVALID_RATE");
    expect(codeOf(() => convertWithRate(1n, -5n, "USD", "UZS"))).toBe("INVALID_RATE");
  });

  it("stays exact for very large amounts", () => {
    const amount = 10n ** 18n;
    expect(convertWithRate(amount, 2_000_000n, "USD", "UZS")).toBe(2n * 10n ** 18n);
  });
});

describe("convertBetween (through the base currency)", () => {
  const rates = { USD: 12_650_500_000n, EUR: 13_900_000_000n };

  it("converts base to foreign and back without drift on whole values", () => {
    expect(convertBetween(126_505_000n, "UZS", "USD", "UZS", rates)).toBe(10_000n);
    expect(convertBetween(10_000n, "USD", "UZS", "UZS", rates)).toBe(126_505_000n);
  });

  it("converts across two foreign currencies with a single rounding step", () => {
    expect(convertBetween(10_000n, "USD", "EUR", "UZS", rates)).toBe(9_101n);
  });

  it("returns the same amount for the same currency, even without rates", () => {
    expect(convertBetween(777n, "USD", "USD", "UZS", {})).toBe(777n);
  });

  it("reports a missing rate", () => {
    expect(codeOf(() => convertBetween(100n, "USD", "RUB", "UZS", rates))).toBe("MISSING_RATE");
  });

  it("rejects a stored rate that is not positive", () => {
    expect(codeOf(() => convertBetween(100n, "USD", "UZS", "UZS", { USD: 0n }))).toBe("INVALID_RATE");
  });

  it("rounds negative amounts symmetrically", () => {
    expect(convertBetween(-10_000n, "USD", "EUR", "UZS", rates)).toBe(-9_101n);
  });
});

describe("applyBps", () => {
  it("applies a percentage given in basis points", () => {
    expect(applyBps(100_000n, 1200)).toBe(12_000n);
    expect(applyBps(0n, 1200)).toBe(0n);
  });

  it("rounds half away from zero", () => {
    expect(applyBps(125n, 1000)).toBe(13n);
    expect(applyBps(-125n, 1000)).toBe(-13n);
  });

  it("rejects fractional basis points", () => {
    expect(codeOf(() => applyBps(100n, 12.5))).toBe("INVALID_AMOUNT");
  });
});

describe("JSON boundary", () => {
  it("serialises bigint as a decimal string", () => {
    expect(minorToJson(-123n)).toBe("-123");
    expect(minorToJson(0n)).toBe("0");
  });

  it("parses decimal strings and rejects everything else", () => {
    expect(minorFromJson("456")).toBe(456n);
    expect(minorFromJson("-7")).toBe(-7n);
    expect(codeOf(() => minorFromJson("1.5"))).toBe("INVALID_AMOUNT");
    expect(codeOf(() => minorFromJson(""))).toBe("INVALID_AMOUNT");
    expect(codeOf(() => minorFromJson("abc"))).toBe("INVALID_AMOUNT");
  });
});