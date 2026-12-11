import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { LogoutButton } from "@/components/app/logout-button";
import { NavLinks } from "@/components/app/nav-links";
import { ThemeToggle } from "@/components/theme-toggle";
import { appMessages } from "@/lib/i18n/app-messages";
import { LOCALE_COOKIE, createTranslator, resolveLocale } from "@/lib/i18n";

export default async function AppLayout({ children }: Readonly<{ children: ReactNode }>) {
  const store = await cookies();
  const locale = resolveLocale(store.get(LOCALE_COOKIE)?.value);
  const t = createTranslator(locale);
  const m = appMessages[locale];

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-line bg-bg/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
          <a href="/" className="flex items-center gap-2 font-semibold tracking-tight">
            <span aria-hidden="true" className="grid h-8 w-8 place-items-center rounded-md bg-road text-sm font-bold text-road-dash">
              {t("app.name").charAt(0)}
            </span>
            <span>{t("app.name")}</span>
          </a>
          <div className="flex items-center gap-2">
            <LocaleSwitcher
              current={locale}
              groupLabel={t("locale.group")}
              names={{ uz: t("locale.uz"), ru: t("locale.ru"), en: t("locale.en") }}
            />
            <ThemeToggle
              groupLabel={t("theme.group")}
              labels={{ light: t("theme.light"), dark: t("theme.dark"), system: t("theme.system") }}
            />
            <LogoutButton label={m["shell.logout"]} />
          </div>
          <div className="w-full">
            <NavLinks
              label={m["shell.nav"]}
              items={[
                { href: "/clients", label: m["nav.clients"] },
                { href: "/vehicles", label: m["nav.vehicles"] },
                { href: "/drivers", label: m["nav.drivers"] },
                { href: "/inventory", label: m["nav.inventory"] },
                { href: "/routing", label: m["nav.routing"] },
              ]}
            />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl space-y-5 px-4 py-6">{children}</main>
    </div>
  );
}