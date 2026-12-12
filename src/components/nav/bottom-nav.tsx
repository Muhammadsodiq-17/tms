"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MORE_SHEET_ID } from "./more-sheet";

const TAB_CLASS = "flex min-h-16 w-full flex-col items-center justify-center gap-1.5 px-1 text-xs";

function Marker({ active }: { active: boolean }) {
  return <span aria-hidden="true" className={`h-1 w-8 rounded-full ${active ? "bg-accent" : "bg-transparent"}`} />;
}

export function BottomNav({
  tabs,
  moreLabel,
  navLabel,
}: {
  tabs: ReadonlyArray<{ id: string; href: string; label: string }>;
  moreLabel: string;
  navLabel: string;
}) {
  const pathname = usePathname();

  return (
    <nav
      aria-label={navLabel}
      data-testid="bottom-nav"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]"
    >
      <ul className="mx-auto flex max-w-lg">
        {tabs.map((tab) => {
          const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
          return (
            <li key={tab.id} className="min-w-0 flex-1">
              <Link
                href={tab.href}
                aria-current={active ? "page" : undefined}
                data-testid={`tab-${tab.id}`}
                className={`${TAB_CLASS} ${active ? "font-bold text-ink" : "text-muted"}`}
              >
                <Marker active={active} />
                <span className="max-w-full truncate">{tab.label}</span>
              </Link>
            </li>
          );
        })}
        <li className="min-w-0 flex-1">
          <button type="button" popoverTarget={MORE_SHEET_ID} data-testid="tab-more" className={`${TAB_CLASS} text-muted`}>
            <Marker active={false} />
            <span>{moreLabel}</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}