export const LOCALES = ["uz", "ru", "en"] as const;
export type AppLocale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: AppLocale = "uz";
export const LOCALE_COOKIE = "tms_locale";
export const LOCALE_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

export type DbLocale = "UZ" | "RU" | "EN";

const DB_TO_APP: Readonly<Record<DbLocale, AppLocale>> = { UZ: "uz", RU: "ru", EN: "en" };
const APP_TO_DB: Readonly<Record<AppLocale, DbLocale>> = { uz: "UZ", ru: "RU", en: "EN" };

export function isAppLocale(value: unknown): value is AppLocale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

/** Accepts "ru", "RU", "ru-RU"; anything else falls back to the default locale. */
export function resolveLocale(value: string | null | undefined): AppLocale {
  if (value === null || value === undefined) return DEFAULT_LOCALE;
  const base = value.toLowerCase().split("-")[0] ?? "";
  return isAppLocale(base) ? base : DEFAULT_LOCALE;
}

export function fromDbLocale(value: DbLocale): AppLocale {
  return DB_TO_APP[value];
}

export function toDbLocale(value: AppLocale): DbLocale {
  return APP_TO_DB[value];
}