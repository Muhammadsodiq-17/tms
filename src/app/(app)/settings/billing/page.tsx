import { cookies } from "next/headers";
import { LOCALE_COOKIE, resolveLocale } from "@/lib/i18n";
import { billingMessages } from "@/lib/i18n/billing-messages";
import { planRequestMessages } from "@/lib/i18n/plan-request-messages";
import { BillingClient } from "./billing-client";

export const dynamic = "force-dynamic";

export default async function BillingPage() {
  const store = await cookies();
  const locale = resolveLocale(store.get(LOCALE_COOKIE)?.value);
  const m = billingMessages[locale];

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{m.title}</h1>
        <p className="text-sm text-muted">{m.intro}</p>
      </div>
      <BillingClient m={m} t={planRequestMessages[locale]} locale={locale} />
    </>
  );
}
