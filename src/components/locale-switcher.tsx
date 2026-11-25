"use client";

import { useRouter } from "next/navigation";
import { useHydrated } from "@/lib/use-hydrated";
import { LOCALES, LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE_SECONDS, type AppLocale } from "@/lib/i18n/locales";

interface LocaleSwitcherProps {
  current: AppLocale;
  groupLabel: string;
  names: Readonly<Record<AppLocale, string>>;
}

function persistLocale(locale: AppLocale): void {
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=${LOCALE_COOKIE_MAX_AGE_SECONDS}; samesite=lax`;
}

export function LocaleSwitcher({ current, groupLabel, names }: LocaleSwitcherProps) {
  const router = useRouter();
  const hydrated = useHydrated();

  function choose(locale: AppLocale): void {
    persistLocale(locale);
    router.refresh();
  }

  return (
    <div
      role="group"
      aria-label={groupLabel}
      data-testid="locale-switcher"
      data-ready={hydrated ? "true" : "false"}
      className="inline-flex rounded-lg border border-line bg-surface p-0.5 text-xs font-semibold"
    >
      {LOCALES.map((locale) => (
        <button
          key={locale}
          type="button"
          data-testid={`locale-${locale}`}
          aria-pressed={current === locale}
          aria-label={names[locale]}
          title={names[locale]}
          onClick={() => choose(locale)}
          className={
            current === locale
              ? "h-8 min-w-8 rounded-md bg-accent px-1.5 text-accent-ink"
              : "h-8 min-w-8 rounded-md px-1.5 text-muted hover:text-ink"
          }
        >
          {locale.toUpperCase()}
        </button>
      ))}
    </div>
  );
}