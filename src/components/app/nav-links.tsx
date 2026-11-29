"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

interface NavLinksProps {
  label: string;
  items: ReadonlyArray<{ href: string; label: string }>;
}

export function NavLinks({ label, items }: NavLinksProps) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className="flex gap-1 overflow-x-auto text-sm">
      {items.map((item) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            data-testid={`nav-${item.href.slice(1)}`}
            className={
              active
                ? "whitespace-nowrap rounded-lg bg-accent px-3 py-2 font-semibold text-accent-ink"
                : "whitespace-nowrap rounded-lg px-3 py-2 text-muted hover:text-ink"
            }
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}