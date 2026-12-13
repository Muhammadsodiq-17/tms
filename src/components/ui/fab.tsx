import Link from "next/link";

/** Floating add button; on phones it sits above the bottom nav. */
export function Fab({ href, label, testId = "fab" }: { href: string; label: string; testId?: string }) {
  return (
    <Link
      href={href}
      aria-label={label}
      title={label}
      data-testid={testId}
      className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-20 grid h-14 w-14 place-items-center rounded-2xl bg-accent text-3xl font-semibold text-accent-ink shadow-xl hover:brightness-95 md:bottom-6 md:right-6"
    >
      <span aria-hidden="true">+</span>
    </Link>
  );
}