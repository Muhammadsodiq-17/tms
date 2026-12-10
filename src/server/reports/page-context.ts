import { cookies, headers } from "next/headers";
import { getEnv } from "@/lib/env";
import { LOCALE_COOKIE, resolveLocale } from "@/lib/i18n";
import { reportMessages } from "@/lib/i18n/report-messages";

/** Lets server pages reuse the Request-based guards. */
export async function reportPageContext() {
  const [headerStore, cookieStore] = await Promise.all([headers(), cookies()]);
  const locale = resolveLocale(cookieStore.get(LOCALE_COOKIE)?.value);
  return {
    locale,
    request: new Request(getEnv().APP_URL, { headers: { cookie: headerStore.get("cookie") ?? "" } }),
    m: reportMessages[locale],
  };
}