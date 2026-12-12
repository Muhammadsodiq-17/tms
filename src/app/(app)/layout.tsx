import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { AppHeader } from "@/components/nav/app-header";
import { BottomNav } from "@/components/nav/bottom-nav";
import { MoreSheet } from "@/components/nav/more-sheet";
import { bottomTabs } from "@/lib/nav/menu";
import { loadShell } from "@/server/nav/shell";
import { appMessages } from "@/lib/i18n/app-messages";
import { LOCALE_COOKIE, resolveLocale } from "@/lib/i18n";

export default async function AppLayout({ children }: Readonly<{ children: ReactNode }>) {
  const store = await cookies();
  const locale = resolveLocale(store.get(LOCALE_COOKIE)?.value);
  const m = appMessages[locale];
  const shell = await loadShell();

  return (
    <div className="min-h-screen">
      <AppHeader locale={locale} shell={shell} />
      <main className="mx-auto max-w-6xl space-y-5 px-4 pb-24 pt-6 md:pb-6">{children}</main>
      {shell === null ? null : (
        <>
          <div className="md:hidden">
            <BottomNav
              tabs={bottomTabs(shell.groups).map((item) => ({ ...item, label: m[`nav.${item.id}`] }))}
              moreLabel={m["shell.more"]}
              navLabel={m["shell.nav"]}
            />
          </div>
          <MoreSheet
            title={m["shell.menu"]}
            closeLabel={m["shell.close"]}
            upgradeLabel={m["plan.upgrade"]}
            groups={shell.groups.map((group) => ({
              id: group.id,
              title: m[`menuGroup.${group.id}`],
              items: group.items.map((item) => ({ ...item, label: m[`nav.${item.id}`] })),
            }))}
          />
        </>
      )}
    </div>
  );
}
