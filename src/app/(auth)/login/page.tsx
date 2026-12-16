import { cookies } from "next/headers";
import { LoginForm } from "@/components/auth/login-form";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { safeNextPath } from "@/lib/auth-paths";
import { authMessages } from "@/lib/i18n/auth-messages";
import { LOCALE_COOKIE, createTranslator, resolveLocale } from "@/lib/i18n";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const INVITE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function firstValue(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const store = await cookies();
  const locale = resolveLocale(store.get(LOCALE_COOKIE)?.value);
  const t = createTranslator(locale);
  const messages = authMessages[locale];
  const subtitleKey = process.env.OTP_CHANNEL === "telegram" ? "login.subtitle.telegram" : "login.subtitle";

  const nextPath = safeNextPath(firstValue(params.next));
  const rawInvite = firstValue(params.invite);
  const inviteToken = rawInvite !== null && INVITE_TOKEN_PATTERN.test(rawInvite) ? rawInvite : null;

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col px-4 py-6">
      <header className="flex items-center justify-between gap-3">
        <a href="/" className="flex items-center gap-2 font-semibold tracking-tight">
          <span
            aria-hidden="true"
            className="grid h-8 w-8 place-items-center rounded-md bg-road text-sm font-bold text-road-dash"
          >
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
        </div>
      </header>

      <main className="flex flex-1 flex-col justify-center py-10">
        <div className="rounded-2xl border border-line bg-surface p-6 shadow-sm">
          <h1 className="text-2xl font-bold tracking-tight">{messages["login.title"]}</h1>
          <p className="mt-2 text-sm text-muted">
            {inviteToken === null ? messages[subtitleKey] : messages["login.invite"]}
          </p>
          <div className="road-line my-5" aria-hidden="true" />
          <LoginForm messages={messages} locale={locale} inviteToken={inviteToken} nextPath={nextPath} />
        </div>
      </main>
    </div>
  );
}