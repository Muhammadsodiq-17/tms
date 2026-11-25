import type { AddOnCode } from "@prisma/client";
import { cookies } from "next/headers";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { ADD_ONS, PLANS, type PlanCode } from "@/lib/catalog";
import { LOCALE_COOKIE, createTranslator, resolveLocale, type MessageKey } from "@/lib/i18n";

const PLAN_KEYS: Readonly<Record<PlanCode, { name: MessageKey; blurb: MessageKey }>> = {
  TRIAL: { name: "plan.TRIAL.name", blurb: "plan.TRIAL.blurb" },
  STARTER: { name: "plan.STARTER.name", blurb: "plan.STARTER.blurb" },
  BUSINESS: { name: "plan.BUSINESS.name", blurb: "plan.BUSINESS.blurb" },
  ENTERPRISE: { name: "plan.ENTERPRISE.name", blurb: "plan.ENTERPRISE.blurb" },
};

const ADD_ON_KEYS: Readonly<Record<AddOnCode, MessageKey>> = {
  GPS: "addon.GPS",
  ROUTING: "addon.ROUTING",
  ANALYTICS: "addon.ANALYTICS",
  INVENTORY: "addon.INVENTORY",
  API_ACCESS: "addon.API_ACCESS",
};

export default async function HomePage() {
  const store = await cookies();
  const locale = resolveLocale(store.get(LOCALE_COOKIE)?.value);
  const t = createTranslator(locale);
  const year = new Date().getUTCFullYear();

  const features: ReadonlyArray<{ id: string; title: string; text: string }> = [
    { id: "orders", title: t("feature.orders.title"), text: t("feature.orders.text") },
    { id: "fleet", title: t("feature.fleet.title"), text: t("feature.fleet.text") },
    { id: "documents", title: t("feature.documents.title"), text: t("feature.documents.text") },
    { id: "finance", title: t("feature.finance.title"), text: t("feature.finance.text") },
    { id: "tracking", title: t("feature.tracking.title"), text: t("feature.tracking.text") },
    { id: "reports", title: t("feature.reports.title"), text: t("feature.reports.text") },
  ];

  const steps: ReadonlyArray<{ id: string; title: string; text: string }> = [
    { id: "1", title: t("how.step1.title"), text: t("how.step1.text") },
    { id: "2", title: t("how.step2.title"), text: t("how.step2.text") },
    { id: "3", title: t("how.step3.title"), text: t("how.step3.text") },
  ];

  const boardRows: ReadonlyArray<{ id: string; route: string; status: string }> = [
    { id: "r1", route: t("hero.board.route1"), status: t("status.loading") },
    { id: "r2", route: t("hero.board.route2"), status: t("status.inTransit") },
    { id: "r3", route: t("hero.board.route3"), status: t("status.delivered") },
  ];

  return (
    <div id="top">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-accent focus:px-3 focus:py-2 focus:text-accent-ink"
      >
        {t("a11y.skip")}
      </a>

      <header className="sticky top-0 z-40 border-b border-line bg-bg/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <a href="#top" className="flex items-center gap-2 font-semibold tracking-tight">
            <span
              aria-hidden="true"
              className="grid h-8 w-8 place-items-center rounded-md bg-road text-sm font-bold text-road-dash"
            >
              {t("app.name").charAt(0)}
            </span>
            <span data-testid="brand">{t("app.name")}</span>
          </a>

          <nav aria-label={t("nav.label")} className="hidden items-center gap-6 text-sm md:flex">
            <a href="#features" className="text-muted hover:text-ink">
              {t("nav.features")}
            </a>
            <a href="#how" className="text-muted hover:text-ink">
              {t("nav.how")}
            </a>
            <a href="#plans" className="text-muted hover:text-ink">
              {t("nav.plans")}
            </a>
          </nav>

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
          </div>
        </div>
      </header>

      <main id="main">
        <section className="mx-auto grid max-w-6xl gap-10 px-4 py-14 md:grid-cols-2 md:items-center md:py-20">
          <div>
            <p className="text-sm font-semibold uppercase tracking-wide text-muted">{t("hero.eyebrow")}</p>
            <h1 className="mt-3 text-4xl font-bold leading-tight tracking-tight md:text-5xl">{t("hero.title")}</h1>
            <p className="mt-4 max-w-xl text-lg text-muted">{t("hero.subtitle")}</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <a
                href="#features"
                className="rounded-lg bg-accent px-5 py-3 font-semibold text-accent-ink hover:brightness-95"
              >
                {t("hero.ctaPrimary")}
              </a>
              <a
                href="#plans"
                className="rounded-lg border border-line bg-surface px-5 py-3 font-semibold hover:border-ink"
              >
                {t("hero.ctaSecondary")}
              </a>
            </div>
          </div>

          <div className="rounded-2xl border border-line bg-surface p-5 shadow-sm">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold">{t("hero.board.title")}</h2>
              <span className="rounded-full border border-line px-2 py-0.5 text-xs text-muted">
                {t("hero.board.sample")}
              </span>
            </div>
            <ul className="mt-4 divide-y divide-line">
              {boardRows.map((row) => (
                <li key={row.id} className="flex items-center justify-between gap-3 py-3">
                  <span className="font-medium">{row.route}</span>
                  <span className="rounded-md border border-line bg-road px-2 py-1 text-xs text-white">
                    {row.status}
                  </span>
                </li>
              ))}
            </ul>
            <div className="road-line mt-4" aria-hidden="true" />
          </div>
        </section>

        <section id="features" className="border-t border-line bg-surface">
          <div className="mx-auto max-w-6xl px-4 py-14">
            <h2 className="text-3xl font-bold tracking-tight">{t("features.title")}</h2>
            <p className="mt-2 max-w-2xl text-muted">{t("features.subtitle")}</p>
            <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {features.map((feature, index) => (
                <li key={feature.id} className="rounded-xl border border-line bg-bg p-5">
                  <span
                    aria-hidden="true"
                    className="inline-grid h-8 w-8 place-items-center rounded-md bg-road text-sm font-semibold text-road-dash"
                  >
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <h3 className="mt-3 text-lg font-semibold">{feature.title}</h3>
                  <p className="mt-1 text-sm text-muted">{feature.text}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="how" className="mx-auto max-w-6xl px-4 py-14">
          <h2 className="text-3xl font-bold tracking-tight">{t("how.title")}</h2>
          <ol className="mt-8 grid gap-4 md:grid-cols-3">
            {steps.map((step) => (
              <li key={step.id} className="rounded-xl border border-line bg-surface p-5">
                <span className="text-sm font-semibold text-muted">{step.id}</span>
                <h3 className="mt-1 text-lg font-semibold">{step.title}</h3>
                <p className="mt-1 text-sm text-muted">{step.text}</p>
              </li>
            ))}
          </ol>
          <div className="road-line mt-10" aria-hidden="true" />
        </section>

        <section id="plans" className="border-t border-line bg-surface">
          <div className="mx-auto max-w-6xl px-4 py-14">
            <h2 className="text-3xl font-bold tracking-tight">{t("plans.title")}</h2>
            <p className="mt-2 max-w-2xl text-muted">{t("plans.subtitle")}</p>
            <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {PLANS.map((plan) => (
                <li key={plan.code} className="flex flex-col rounded-xl border border-line bg-bg p-5">
                  <h3 className="text-lg font-semibold">{t(PLAN_KEYS[plan.code].name)}</h3>
                  <p className="mt-1 text-sm text-muted">{t(PLAN_KEYS[plan.code].blurb)}</p>
                  <p className="mt-4 font-semibold">{t("plans.vehicles", { count: plan.maxVehicles })}</p>
                  {plan.trialDays > 0 ? (
                    <p className="mt-1 text-sm text-muted">{t("plans.trialDays", { days: plan.trialDays })}</p>
                  ) : null}
                </li>
              ))}
            </ul>

            <h3 className="mt-10 text-xl font-semibold">{t("plans.addons.title")}</h3>
            <p className="mt-1 text-sm text-muted">{t("plans.addons.text")}</p>
            <ul className="mt-4 flex flex-wrap gap-2">
              {ADD_ONS.map((addOn) => (
                <li key={addOn.code} className="rounded-full border border-line bg-bg px-3 py-1 text-sm">
                  {t(ADD_ON_KEYS[addOn.code])}
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-14">
          <div className="rounded-2xl bg-road p-8 text-white">
            <h2 className="text-2xl font-bold">{t("cta.title")}</h2>
            <p className="mt-2 max-w-2xl text-white/80">{t("cta.text")}</p>
            <div className="road-line mt-6" aria-hidden="true" />
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-col gap-1 px-4 py-6 text-sm text-muted sm:flex-row sm:justify-between">
          <p>{t("footer.rights", { year, name: t("app.name") })}</p>
          <p>{t("footer.note")}</p>
        </div>
      </footer>
    </div>
  );
}