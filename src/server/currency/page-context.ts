import { cookies, headers } from "next/headers";
import { LOCALE_COOKIE, resolveLocale } from "@/lib/i18n";
import { currencyMessages } from "@/lib/i18n/currency-messages";

/** Lets server pages reuse the Request-based guards. */
export async function currencyPageContext(appUrl: string) {
  const [headerStore, cookieStore] = await Promise.all([headers(), cookies()]);
  const locale = resolveLocale(cookieStore.get(LOCALE_COOKIE)?.value);
  return {
    request: new Request(appUrl, { headers: { cookie: headerStore.get("cookie") ?? "" } }),
    m: currencyMessages[locale],
  };
}