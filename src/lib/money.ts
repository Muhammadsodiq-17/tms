import type { AppLocale } from "./i18n/locales";

/*
 * Money rules
 * - Amounts are bigint minor units (UZS tiyin, USD cents, EUR cents, RUB kopecks).
 * - RATE_SCALE = 1_000_000. A stored exchange rate (ExchangeRate.rateScaled) means:
 *     base-currency units per 1 unit of the foreign currency, multiplied by 1_000_000.
 *   Example: 1 USD = 12,650.50 UZS is stored as 12_650_500_000.
 * - Every conversion multiplies first and divides once, so rounding happens exactly once.
 * - Rounding rule: round half away from zero (2.5 -> 3, -2.5 -> -3).
 * - JSON carries amounts as decimal strings (see minorToJson); never as numbers.
 */

export const CURRENCIES = ["UZS", "USD", "EUR", "RUB"] as const;
export type CurrencyCode = (typeof CURRENCIES)[number];

export const CURRENCY_MINOR_DIGITS: Readonly<Record<CurrencyCode, number>> = {
  UZS: 2,
  USD: 2,
  EUR: 2,
  RUB: 2,
};

export const RATE_SCALE = 1_000_000n;
export const RATE_SCALE_DIGITS = 6;

export type MoneyErrorCode =
  | "INVALID_AMOUNT"
  | "INVALID_RATE"
  | "MISSING_RATE"
  | "DIVISION_BY_ZERO";

export class MoneyError extends Error {
  readonly code: MoneyErrorCode;

  constructor(code: MoneyErrorCode, message: string) {
    super(message);
    this.name = "MoneyError";
    this.code = code;
  }
}

export function isCurrencyCode(value: string): value is CurrencyCode {
  return (CURRENCIES as readonly string[]).includes(value);
}

function pow10(exponent: number): bigint {
  return 10n ** BigInt(exponent);
}

function countOf(text: string, char: string): number {
  return text.split(char).length - 1;
}

function invalidAmount(input: string): MoneyError {
  return new MoneyError("INVALID_AMOUNT", `Cannot read "${input}" as an amount`);
}

function assertPositiveRate(rateScaled: bigint): void {
  if (rateScaled <= 0n) {
    throw new MoneyError("INVALID_RATE", "Exchange rate must be greater than zero");
  }
}

// ───────────── Rounding ─────────────

export function divRoundHalfAwayFromZero(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new MoneyError("DIVISION_BY_ZERO", "Denominator must be greater than zero");
  }
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  const twiceRemainder = (remainder < 0n ? -remainder : remainder) * 2n;
  if (twiceRemainder >= denominator) {
    return numerator < 0n ? quotient - 1n : quotient + 1n;
  }
  return quotient;
}

// ───────────── Formatting ─────────────

const SEPARATORS: Readonly<Record<AppLocale, { group: string; decimal: string }>> = {
  en: { group: ",", decimal: "." },
  ru: { group: "\u00A0", decimal: "," },
  uz: { group: "\u00A0", decimal: "," },
};

const CURRENCY_LABELS: Readonly<Record<CurrencyCode, Readonly<Record<AppLocale, string>>>> = {
  UZS: { uz: "so'm", ru: "сум", en: "UZS" },
  USD: { uz: "$", ru: "$", en: "$" },
  EUR: { uz: "€", ru: "€", en: "€" },
  RUB: { uz: "₽", ru: "₽", en: "₽" },
};

function groupDigits(digits: string, separator: string): string {
  const firstGroupLength = digits.length % 3 === 0 ? 3 : digits.length % 3;
  let result = digits.slice(0, firstGroupLength);
  for (let index = firstGroupLength; index < digits.length; index += 3) {
    result += separator + digits.slice(index, index + 3);
  }
  return result;
}

export interface FormatOptions {
  /** "auto" hides a zero fraction (1 500), "always" shows it (1 500,00). Default "auto". */
  fraction?: "auto" | "always";
}

export function formatMinor(
  amountMinor: bigint,
  currency: CurrencyCode,
  locale: AppLocale,
  options: FormatOptions = {},
): string {
  const digits = CURRENCY_MINOR_DIGITS[currency];
  const separators = SEPARATORS[locale];
  const negative = amountMinor < 0n;
  const absolute = negative ? -amountMinor : amountMinor;
  const unit = pow10(digits);
  const whole = absolute / unit;
  const fraction = absolute % unit;

  let text = groupDigits(whole.toString(), separators.group);
  if (digits > 0 && (options.fraction === "always" || fraction !== 0n)) {
    text += separators.decimal + fraction.toString().padStart(digits, "0");
  }
  return negative ? `-${text}` : text;
}

export function formatMoney(
  amountMinor: bigint,
  currency: CurrencyCode,
  locale: AppLocale,
  options: FormatOptions = {},
): string {
  return `${formatMinor(amountMinor, currency, locale, options)}\u00A0${CURRENCY_LABELS[currency][locale]}`;
}

// ───────────── Parsing ─────────────

/*
 * parseMinor accepts what people type, without locale guessing:
 * - spaces (including non-breaking) are ignored
 * - "." and "," may each be a decimal or a grouping separator:
 *   - both present: the last one is the decimal separator, the other groups thousands
 *   - one kind, repeated: grouping ("1.234.567")
 *   - one kind, once: decimal when 1..digits digits follow ("12,5"), otherwise it must be
 *     a valid thousands group ("1,234"); "0,125" and "1,2345" are rejected
 * - at most `digits` fraction digits; no rounding of user input
 */
function findDecimalIndex(body: string, digits: number): number {
  const lastDot = body.lastIndexOf(".");
  const lastComma = body.lastIndexOf(",");
  if (lastDot === -1 && lastComma === -1) return -1;

  if (lastDot !== -1 && lastComma !== -1) {
    const decimalChar = lastDot > lastComma ? "." : ",";
    return countOf(body, decimalChar) === 1 ? Math.max(lastDot, lastComma) : -2;
  }

  const separator = lastDot !== -1 ? "." : ",";
  const index = lastDot !== -1 ? lastDot : lastComma;
  if (countOf(body, separator) > 1) return -1;
  const digitsAfter = body.length - index - 1;
  return digitsAfter >= 1 && digitsAfter <= digits ? index : -1;
}

export function parseMinor(input: string, currency: CurrencyCode): bigint {
  const digits = CURRENCY_MINOR_DIGITS[currency];
  let body = input.replace(/\s/g, "");
  let negative = false;

  if (body.startsWith("-")) {
    negative = true;
    body = body.slice(1);
  } else if (body.startsWith("+")) {
    body = body.slice(1);
  }

  if (body === "" || !/^[0-9.,]+$/.test(body)) throw invalidAmount(input);
  if (/^[.,]|[.,]$|[.,]{2}/.test(body)) throw invalidAmount(input);

  const decimalIndex = findDecimalIndex(body, digits);
  if (decimalIndex === -2) throw invalidAmount(input);

  const wholeRaw = decimalIndex === -1 ? body : body.slice(0, decimalIndex);
  const fractionRaw = decimalIndex === -1 ? "" : body.slice(decimalIndex + 1);

  const wholeSeparators = wholeRaw.replace(/[0-9]/g, "");
  if (wholeSeparators.length > 0) {
    const sameSeparator = new Set(wholeSeparators).size === 1;
    if (!sameSeparator || !/^[1-9][0-9]{0,2}(?:[.,][0-9]{3})+$/.test(wholeRaw)) {
      throw invalidAmount(input);
    }
  }
  if (fractionRaw.length > digits) throw invalidAmount(input);

  const wholeDigits = wholeRaw.replace(/[.,]/g, "");
  const fractionDigits = fractionRaw.padEnd(digits, "0");
  const minor = BigInt(wholeDigits) * pow10(digits) + BigInt(fractionDigits === "" ? "0" : fractionDigits);
  return negative ? -minor : minor;
}

export function tryParseMinor(input: string, currency: CurrencyCode): bigint | null {
  try {
    return parseMinor(input, currency);
  } catch (error) {
    if (error instanceof MoneyError) return null;
    throw error;
  }
}

// ───────────── Rates ─────────────

/** "12650.5" or "12650,5" -> 12_650_500_000n. At most 6 decimals, must be greater than zero. */
export function parseRate(input: string): bigint {
  const compact = input.replace(/\s/g, "");
  if (!/^[0-9]+(?:[.,][0-9]{1,6})?$/.test(compact)) {
    throw new MoneyError("INVALID_RATE", `Cannot read "${input}" as an exchange rate`);
  }
  const [whole = "0", fraction = ""] = compact.split(/[.,]/);
  const rateScaled = BigInt(whole) * RATE_SCALE + BigInt(fraction.padEnd(RATE_SCALE_DIGITS, "0"));
  assertPositiveRate(rateScaled);
  return rateScaled;
}

/** 12_650_500_000n -> "12650.50" (technical form, "." decimal, at least 2 decimals). */
export function formatRate(rateScaled: bigint): string {
  assertPositiveRate(rateScaled);
  const whole = rateScaled / RATE_SCALE;
  const fraction = (rateScaled % RATE_SCALE).toString().padStart(RATE_SCALE_DIGITS, "0");
  const trimmed = fraction.replace(/0+$/, "");
  return `${whole.toString()}.${trimmed.length < 2 ? trimmed.padEnd(2, "0") : trimmed}`;
}

// ───────────── Conversion ─────────────

/**
 * Converts with one stored rate: `rateScaled` is units of `to` per 1 unit of `from`, times RATE_SCALE.
 * Digit-aware, so currencies with different minor digits would still convert correctly.
 */
export function convertWithRate(
  amountMinor: bigint,
  rateScaled: bigint,
  from: CurrencyCode,
  to: CurrencyCode,
): bigint {
  assertPositiveRate(rateScaled);
  const numerator = amountMinor * rateScaled * pow10(CURRENCY_MINOR_DIGITS[to]);
  const denominator = RATE_SCALE * pow10(CURRENCY_MINOR_DIGITS[from]);
  return divRoundHalfAwayFromZero(numerator, denominator);
}

/** Rates against the company base currency. The base currency itself needs no entry. */
export type RateTable = Readonly<Partial<Record<CurrencyCode, bigint>>>;

function rateToBase(currency: CurrencyCode, base: CurrencyCode, rates: RateTable): bigint {
  if (currency === base) return RATE_SCALE;
  const rate = rates[currency];
  if (rate === undefined) {
    throw new MoneyError("MISSING_RATE", `No exchange rate stored for ${currency}`);
  }
  assertPositiveRate(rate);
  return rate;
}

/** Converts between any two currencies through the base currency with a single rounding step. */
export function convertBetween(
  amountMinor: bigint,
  from: CurrencyCode,
  to: CurrencyCode,
  base: CurrencyCode,
  rates: RateTable,
): bigint {
  if (from === to) return amountMinor;
  const fromRate = rateToBase(from, base, rates);
  const toRate = rateToBase(to, base, rates);
  const numerator = amountMinor * fromRate * pow10(CURRENCY_MINOR_DIGITS[to]);
  const denominator = toRate * pow10(CURRENCY_MINOR_DIGITS[from]);
  return divRoundHalfAwayFromZero(numerator, denominator);
}

/** Percentage in basis points (1200 = 12%), rounded half away from zero. */
export function applyBps(amountMinor: bigint, basisPoints: number): bigint {
  if (!Number.isInteger(basisPoints)) {
    throw new MoneyError("INVALID_AMOUNT", "Basis points must be an integer");
  }
  return divRoundHalfAwayFromZero(amountMinor * BigInt(basisPoints), 10_000n);
}

// ───────────── JSON boundary ─────────────

export function minorToJson(amountMinor: bigint): string {
  return amountMinor.toString();
}

export function minorFromJson(value: string): bigint {
  if (!/^-?[0-9]+$/.test(value)) {
    throw new MoneyError("INVALID_AMOUNT", "Amount must be a string of digits");
  }
  return BigInt(value);
}