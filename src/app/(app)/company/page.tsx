import { cookies, headers } from "next/headers";
import Link from "next/link";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { CARD_CLASS, ForbiddenNotice } from "@/components/app/ui";
import { visibleSettings, visibleTabs } from "@/lib/company/tabs";
import { createTranslator, LOCALE_COOKIE, resolveLocale } from "@/lib/i18n";
import { appMessages } from "@/lib/i18n/app-messages";
import { prisma } from "@/lib/prisma";
import { requireCompany } from "@/server/auth/guards";
import { getDeps } from "@/server/deps";
import { ApiError } from "@/server/http";
import { hasFeature } from "@/server/plans/deps";

export const dynamic = "force-dynamic";

function Details({ rows }: { rows: ReadonlyArray<[string, string | null]> }) {
  return (
    <dl className={`${CARD_CLASS} grid gap-3 sm:grid-cols-2`}>
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs text-muted">{label}</dt>
          <dd className="font-medium">{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

export default async function CompanyPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const [headerStore, cookieStore, params] = await Promise.all([headers(), cookies(), searchParams]);
  const locale = resolveLocale(cookieStore.get(LOCALE_COOKIE)?.value);
  const m = appMessages[locale];
  const deps = getDeps();
  const request = new Request(deps.appUrl, { headers: { cookie: headerStore.get("cookie") ?? "" } });
  const member = await requireCompany(request, deps).catch((error: unknown) => {
    if (error instanceof ApiError) return null;
    throw error;
  });
  if (member === null) return <ForbiddenNotice messages={m} />;

  const { user, companyId } = member;
  const grants = await deps.engine.grantsFor(companyId, user.role);
  const tabs = visibleTabs(grants);
  const requested = tabs.find((item) => item.id === params.tab)?.id;
  const tab = requested === "company" || requested === "settings" ? requested : "profile";

  const company =
    tab === "company"
      ? await prisma.company.findUnique({
          where: { id: companyId },
          select: { name: true, legalName: true, tin: true, address: true, city: true, phone: true, timezone: true, baseCurrency: true },
        })
      : null;
  const settings =
    tab === "settings"
      ? await Promise.all(
          visibleSettings(grants).map(async (item) => ({
            ...item,
            locked: item.feature !== undefined && !(await hasFeature(companyId, item.feature)),
          })),
        )
      : [];
  const t = createTranslator(locale);

  return (
    <>
      <h1 className="text-2xl font-bold tracking-tight">{m["company.title"]}</h1>
      <nav aria-label={m["company.title"]} className="flex gap-2 overflow-x-auto">
        {tabs.map((item) => (
          <Link
            key={item.id}
            href={item.href}
            aria-current={item.id === tab ? "page" : undefined}
            data-testid={`company-tab-${item.id}`}
            className={`flex min-h-11 items-center whitespace-nowrap rounded-full border px-4 text-sm font-semibold ${
              item.id === tab ? "border-accent bg-accent text-accent-ink" : "border-line"
            }`}
          >
            {m[`company.tab.${item.id}`]}
          </Link>
        ))}
      </nav>

      {tab === "profile" ? (
        <Details
          rows={[
            [m["company.field.fullName"], user.fullName],
            [m["company.field.role"], m[`shell.role.${user.role}`]],
            [m["company.field.phone"], user.phone],
            [m["company.field.email"], user.email],
          ]}
        />
      ) : null}

      {company === null ? null : (
        <Details
          rows={[
            [m["company.field.name"], company.name],
            [m["company.field.legalName"], company.legalName],
            [m["company.field.tin"], company.tin],
            [m["company.field.address"], company.address],
            [m["company.field.city"], company.city],
            [m["company.field.phone"], company.phone],
            [m["company.field.timezone"], company.timezone],
            [m["company.field.currency"], company.baseCurrency],
          ]}
        />
      )}

      {tab === "settings" ? (
        <>
          <ul className="grid gap-2 sm:grid-cols-2">
            {settings.map((item) => (
              <li key={item.id}>
                <Link
                  href={item.locked ? "/settings/billing" : item.href}
                  data-testid={`setting-${item.id}`}
                  className={`${CARD_CLASS} flex min-h-14 items-center justify-between gap-3 font-medium`}
                >
                  {m[`company.setting.${item.id}`]}
                  {item.locked ? <span className="text-xs text-muted underline">{m["plan.upgrade"]}</span> : null}
                </Link>
              </li>
            ))}
          </ul>
          <div className={`${CARD_CLASS} flex flex-wrap items-center justify-between gap-3`}>
            <span className="font-medium">{m["company.field.language"]}</span>
            <LocaleSwitcher
              current={locale}
              groupLabel={t("locale.group")}
              names={{ uz: t("locale.uz"), ru: t("locale.ru"), en: t("locale.en") }}
            />
          </div>
        </>
      ) : null}
    </>
  );
}