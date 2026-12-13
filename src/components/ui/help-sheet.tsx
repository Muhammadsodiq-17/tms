"use client";

import { usePathname } from "next/navigation";
import { helpTopicFor, type HelpTopic } from "@/lib/help/topics";

export function HelpSheet({
  openLabel,
  title,
  closeLabel,
  tips,
}: {
  openLabel: string;
  title: string;
  closeLabel: string;
  tips: Record<HelpTopic, readonly string[]>;
}) {
  const topic = helpTopicFor(usePathname());

  return (
    <>
      <button
        type="button"
        popoverTarget="help-sheet"
        aria-label={openLabel}
        data-testid="help-button"
        className="h-11 min-w-11 rounded-full border border-line px-3 text-sm font-bold"
      >
        ?
      </button>
      <div
        id="help-sheet"
        popover="auto"
        role="dialog"
        aria-label={title}
        data-testid="help-sheet"
        data-topic={topic}
        className="fixed inset-x-0 bottom-0 top-auto m-0 mx-auto max-h-[70dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-line bg-surface p-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] text-ink backdrop:bg-black/50"
      >
        <h2 className="text-lg font-bold">{title}</h2>
        <ul className="mt-3 space-y-3">
          {tips[topic].map((tip) => (
            <li key={tip} className="border-l-4 border-accent pl-3 text-sm">
              {tip}
            </li>
          ))}
        </ul>
        <button
          type="button"
          popoverTarget="help-sheet"
          popoverTargetAction="hide"
          className="mt-4 h-11 w-full rounded-full border border-line text-sm font-semibold"
        >
          {closeLabel}
        </button>
      </div>
    </>
  );
}