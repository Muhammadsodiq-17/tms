import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { NavLinks } from "@/components/app/nav-links";
import { complianceMessages } from "@/lib/i18n/compliance-messages";
import { LOCALE_COOKIE, resolveLocale } from "@/lib/i18n";

export default async function SettingsLayout({ children }: Readonly<{ children: ReactNode }>) {
  const store = await cookies();
  const c = complianceMessages[resolveLocale(store.get(LOCALE_COOKIE)?.value)];
  return (
    <div className="space-y-5">
      <NavLinks
        label={c["settings.nav.label"]}
        items={[
          { href: "/settings/cargo-rules", label: c["settings.nav.cargoRules"] },
          { href: "/settings/document-control", label: c["settings.nav.documentControl"] },
        ]}
      />
      {children}
    </div>
  );
}