"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import type { TourState, TourUpdate } from "@/server/tour/service";

export interface TourText {
  label: string;
  welcomeTitle: string;
  welcomeBody: string;
  start: string;
  skip: string;
  back: string;
  next: string;
  finish: string;
  steps: ReadonlyArray<{ title: string; body: string }>;
}

const BUTTON = "h-11 rounded-full border border-line px-4 text-sm font-semibold";
const PRIMARY = "h-11 rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink";

export function FirstRunTour({
  text,
  links,
}: {
  text: TourText;
  links: ReadonlyArray<ReadonlyArray<{ href: string; label: string }>>;
}) {
  const pathname = usePathname();
  const [state, setState] = useState<TourState | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/tour", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (response.ok) setState(((await response.json()) as { tour: TourState }).tour);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  if (state === null || state.finished) return null;
  // The welcome card appears only on the dashboard; a started tour follows the user.
  if (state.step === 0 && pathname !== "/dashboard") return null;

  function send(update: TourUpdate): void {
    setState(update.action === "step" ? { step: update.step, finished: false } : { step: 0, finished: true });
    void fetch("/api/tour", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(update),
      keepalive: true,
    }).catch(() => undefined);
  }

  const step = state.step;
  const current = step === 0 ? null : text.steps[step - 1];
  const last = step === text.steps.length;

  return (
    <div
      role="dialog"
      aria-label={text.label}
      data-testid="tour"
      className="fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 mx-auto max-w-md rounded-2xl border-2 border-accent bg-surface p-4 text-ink shadow-xl md:bottom-4"
    >
      {step === 0 ? null : (
        <p className="text-xs font-semibold text-muted">
          {step}/{text.steps.length}
        </p>
      )}
      <h2 className="text-lg font-bold">{current?.title ?? text.welcomeTitle}</h2>
      <p className="mt-1 text-sm">{current?.body ?? text.welcomeBody}</p>
      {step === 0 ? null : (
        <p className="mt-2 flex flex-wrap gap-3">
          {(links[step - 1] ?? []).map((link) => (
            <Link key={link.href} href={link.href} className="text-sm font-semibold underline">
              {link.label} →
            </Link>
          ))}
        </p>
      )}
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <button type="button" data-testid="tour-skip" onClick={() => send({ action: "dismiss" })} className={`${BUTTON} mr-auto`}>
          {text.skip}
        </button>
        {step > 1 ? (
          <button type="button" onClick={() => send({ action: "step", step: step - 1 })} className={BUTTON}>
            {text.back}
          </button>
        ) : null}
        <button
          type="button"
          data-testid="tour-next"
          onClick={() => send(last ? { action: "complete" } : { action: "step", step: step + 1 })}
          className={PRIMARY}
        >
          {step === 0 ? text.start : last ? text.finish : text.next}
        </button>
      </div>
    </div>
  );
}