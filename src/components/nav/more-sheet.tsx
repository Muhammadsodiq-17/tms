"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef } from "react";

export const MORE_SHEET_ID = "more-sheet";

export interface SheetGroup {
  id: string;
  title: string;
  items: ReadonlyArray<{ id: string; href: string; label: string; locked: boolean }>;
}

export function MoreSheet({
  groups,
  title,
  closeLabel,
  upgradeLabel,
}: {
  groups: readonly SheetGroup[];
  title: string;
  closeLabel: string;
  upgradeLabel: string;
}) {
  const pathname = usePathname();
  const ref = useRef<HTMLDivElement>(null);

  return (
    <div
      ref={ref}
      id={MORE_SHEET_ID}
      popover="auto"
      role="dialog"
      aria-label={title}
      data-testid="more-sheet"
      className="fixed inset-x-0 bottom-0 top-auto m-0 mx-auto max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-line bg-surface px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] text-ink backdrop:bg-black/50 md:right-auto md:top-0 md:mx-0 md:h-dvh md:max-h-none md:w-80 md:rounded-none"
    >
      <div className="sticky top-0 flex items-center justify-between bg-surface py-3">
        <h2 className="text-lg font-bold">{title}</h2>
        <button
          type="button"
          popoverTarget={MORE_SHEET_ID}
          popoverTargetAction="hide"
          className="h-11 rounded-full border border-line px-4 text-sm font-semibold"
        >
          {closeLabel}
        </button>
      </div>
      {groups.map((group) => (
        <section key={group.id} className="mt-4">
          <h3 className="text-xs font-semibold uppercase tracking-widest text-muted">{group.title}</h3>
          <ul className="mt-2 grid grid-cols-2 gap-2">
            {group.items.map((item) => {
              const active = !item.locked && (pathname === item.href || pathname.startsWith(`${item.href}/`));
              return (
                <li key={item.id}>
                  <Link
                    href={item.href}
                    onClick={() => ref.current?.hidePopover()}
                    aria-current={active ? "page" : undefined}
                    data-testid={`menu-${item.id}`}
                    className={`flex min-h-14 flex-col justify-center rounded-xl border-l-4 bg-bg px-3 py-2 text-sm font-medium ${
                      active ? "border-accent" : "border-line"
                    }`}
                  >
                    <span>{item.label}</span>
                    {item.locked ? <span className="text-xs text-muted underline">{upgradeLabel}</span> : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}