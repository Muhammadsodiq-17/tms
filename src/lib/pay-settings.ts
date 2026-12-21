import { CURRENCIES, minorToJson, tryParseMinor, type CurrencyCode } from "./money";

export interface PaySettingsValues {
  currency: string;
  base: string;
  perTrip: string;
}

export interface PaySettingsBody {
  payCurrency: CurrencyCode;
  defaultBasePayMinor: string;
  defaultPerTripPayMinor: string;
}

/** The server accepts at most 18 digits (see driverPaySchema). */
const MAX_DIGITS = 18;

function readAmount(input: string, currency: CurrencyCode): string | null {
  const minor = tryParseMinor(input, currency);
  if (minor === null || minor < BigInt(0)) return null;
  const text = minorToJson(minor);
  return text.length <= MAX_DIGITS ? text : null;
}

/** The body of PATCH /api/payroll/drivers/[id], or null when the currency is unknown or an amount cannot be read. */
export function buildPaySettingsBody(values: PaySettingsValues): PaySettingsBody | null {
  const currency = CURRENCIES.find((code) => code === values.currency);
  if (currency === undefined) return null;
  const base = readAmount(values.base, currency);
  const perTrip = readAmount(values.perTrip, currency);
  if (base === null || perTrip === null) return null;
  return { payCurrency: currency, defaultBasePayMinor: base, defaultPerTripPayMinor: perTrip };
}