import type { AppLocale } from "@/lib/i18n/locales";
import { formatMoney, minorFromJson, type CurrencyCode } from "@/lib/money";

const DECIMAL: Readonly<Record<AppLocale, string>> = { uz: ",", ru: ",", en: "." };

/** Exact formatting of a decimal-string amount; a broken value shows a dash instead of crashing the page. */
export function formatJsonMoney(value: string, currency: CurrencyCode, locale: AppLocale): string {
  try {
    return formatMoney(minorFromJson(value), currency, locale);
  } catch {
    return "—";
  }
}

/** Basis points as a percentage with two decimals, using integer maths only (7512 -> "75.12%"). */
export function formatBps(bps: number | null, locale: AppLocale): string {
  if (bps === null || !Number.isFinite(bps)) return "—";
  const rounded = Math.round(bps);
  const absolute = Math.abs(rounded);
  const whole = Math.trunc(absolute / 100);
  const fraction = String(absolute % 100).padStart(2, "0");
  return `${rounded < 0 ? "-" : ""}${whole}${DECIMAL[locale]}${fraction}%`;
}

/** Replaces {name} placeholders. A placeholder without a value is left as written. */
export function fillTemplate(template: string, params: Readonly<Record<string, string>>): string {
  return template.replace(/\{(\w+)\}/g, (match: string, name: string) => params[name] ?? match);
}