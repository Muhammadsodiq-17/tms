import type { Messages } from "@/lib/app-ui";
import { CURRENCY_MINOR_DIGITS, type CurrencyCode } from "@/lib/money";

/** Plain input text for an edit form: "1500" or "1500.50", with no grouping, so tryParseMinor reads it back exactly. */
export function minorToInput(amountMinor: bigint, currency: CurrencyCode): string {
  const digits = CURRENCY_MINOR_DIGITS[currency];
  const text = amountMinor.toString().padStart(digits + 1, "0");
  const whole = text.slice(0, text.length - digits);
  const fraction = text.slice(text.length - digits);
  return /^0*$/.test(fraction) ? whole : `${whole}.${fraction}`;
}

/** Only the messages a client component needs, so the whole table is not sent to the browser. */
export function pickLabels(messages: Messages, prefixes: readonly string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(messages)) {
    if (prefixes.some((prefix) => key.startsWith(prefix))) result[key] = value;
  }
  return result;
}