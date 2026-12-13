import Link from "next/link";
import { LogoutButton } from "@/components/app/logout-button";
import { NavLinks } from "@/components/app/nav-links";
import { CurrencySwitcher } from "@/components/nav/currency-switcher";
import { HelpSheet } from "@/components/ui/help-sheet";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { toneClass } from "@/lib/app-ui";
import { bannerView } from "@/lib/billing-view";
import { createTranslator } from "@/lib/i18n";
import { appMessages } from "@/lib/i18n/app-messages";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { billingMessages } from "@/lib/i18n/billing-messages";
import type { AppLocale } from "@/lib/i18n/locales";
import type { ShellData } from "@/server/nav/shell";

const PILL = "flex h-11 min-w-11 items-center justify-center gap-1 rounded-full border border-line px-3 text-sm font-semibold";
const PANEL = "fixed inset-auto right-3 top-16 m-0 w-72 rounded-2xl border border-line bg-surface p-4 text-ink shadow-xl";
const BANNER_TONE = { info: "muted", warning: "warning", danger: "danger" } as const;

export function AppHeader({ locale, shell }: { locale: AppLocale; shell: ShellData | null }) {
  const t = createTranslator(locale);
  const m = appMessages[locale];
  const banner =
    shell === null
      ? null
      : bannerView(
          billingMessages[locale],
          shell.banner.kind === "expired"
            ? { kind: "expired", endedAt: shell.banner.endedAt?.toISOString() ?? null }
            : shell.banner,
          locale,
        );
  const links = (shell?.groups ?? [])
    .flatMap((group) => group.items)
    .filter((item) => !item.locked)
    .map((item) => ({ href: item.href, label: m[`nav.${item.id}`] }));

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-bg/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-3">
        {shell === null ? null : (
          // "more-sheet" is MORE_SHEET_ID; a server component cannot import it from a client file.
          <button type="button" popoverTarget="more-sheet" aria-label={m["shell.menu"]} data-testid="menu-button" className={PILL}>
            ☰
          </button>
        )}
        <a href="/" className="mr-auto flex items-center gap-2 font-semibold tracking-tight">
          <span aria-hidden="true" className="grid h-8 w-8 place-items-center rounded-md bg-road text-sm font-bold text-road-dash">
            {t("app.name").charAt(0)}
          </span>
          <span>{t("app.name")}</span>
        </a>

        {shell === null ? (
          <LogoutButton label={m["shell.logout"]} />
        ) : (
          <>
            {shell.usage === null ? null : (
              <Link
                href="/settings/billing"
                data-testid="usage-chip"
                aria-label={fillTemplate(m["plan.usage.vehicles"], { used: shell.usage.used, max: shell.usage.max })}
                className={PILL}
              >
                🚚 {shell.usage.used}/{shell.usage.max}
              </Link>
            )}
            <HelpSheet
              openLabel={m["help.open"]}
              title={m["help.title"]}
              closeLabel={m["shell.close"]}
              tips={{
                dashboard: [m["help.tip.dashboard.1"], m["help.tip.dashboard.2"]],
                orders: [m["help.tip.orders.1"], m["help.tip.orders.2"]],
                clients: [m["help.tip.clients.1"], m["help.tip.clients.2"]],
                vehicles: [m["help.tip.vehicles.1"], m["help.tip.vehicles.2"]],
                drivers: [m["help.tip.drivers.1"], m["help.tip.drivers.2"]],
                documents: [m["help.tip.documents.1"], m["help.tip.documents.2"]],
                finance: [m["help.tip.finance.1"], m["help.tip.finance.2"]],
                company: [m["help.tip.company.1"], m["help.tip.company.2"]],
                general: [m["help.tip.general.1"], m["help.tip.general.2"]],
              }}
            />
            <button type="button" popoverTarget="bell-panel" aria-label={m["shell.notifications"]} data-testid="bell" className={PILL}>
              🔔{shell.unread > 0 ? <span data-testid="unread-count">{shell.unread}</span> : null}
            </button>
            <button type="button" popoverTarget="user-panel" aria-label={m["shell.account"]} data-testid="user-menu" className={PILL}>
              {shell.userName.charAt(0).toUpperCase()}
            </button>
            <div id="bell-panel" popover="auto" className={PANEL}>
              <h2 className="font-semibold">{m["shell.notifications"]}</h2>
              {shell.notifications.length === 0 ? (
                <p className="mt-2 text-sm text-muted">{m["shell.noNotifications"]}</p>
              ) : (
                <ul className="mt-2 space-y-2 text-sm">
                  {shell.notifications.map((item) => (
                    <li key={item.id}>
                      <p className="font-medium">{item.title}</p>
                      <p className="text-muted">{item.body}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div id="user-panel" popover="auto" className={PANEL}>
              <p className="font-semibold">{shell.userName}</p>
              <p className="mb-3 text-sm text-muted">{m[`shell.role.${shell.role}`]}</p>
              <LogoutButton label={m["shell.logout"]} />
            </div>
          </>
        )}

        <div className="flex w-full flex-wrap items-center justify-end gap-2">
          {shell?.currency ? (
            <CurrencySwitcher current={shell.currency} label={m["shell.currency"]} errorText={m["shell.currencyError"]} />
          ) : null}
          <LocaleSwitcher
            current={locale}
            groupLabel={t("locale.group")}
            names={{ uz: t("locale.uz"), ru: t("locale.ru"), en: t("locale.en") }}
          />
          <ThemeToggle
            groupLabel={t("theme.group")}
            labels={{ light: t("theme.light"), dark: t("theme.dark"), system: t("theme.system") }}
          />
        </div>
        {links.length === 0 ? null : (
          <div className="hidden w-full md:block">
            <NavLinks label={m["shell.nav"]} items={links} />
          </div>
        )}
      </div>
      {banner === null ? null : (
        <div role="status" data-testid={`banner-${banner.kind}`} className={`border-t px-4 py-2 text-center text-sm ${toneClass(BANNER_TONE[banner.tone])}`}>
          {banner.text} {banner.detail}{" "}
          <Link href="/settings/billing" className="font-semibold underline">
            {m["plan.upgrade"]}
          </Link>
        </div>
      )}
    </header>
  );
}