import type { ReportMessages } from "@/lib/i18n/report-messages";
import { CHECKLIST_PATHS, type DashboardJson } from "@/lib/reports/types";

export function Checklist({ m, checklist }: { m: ReportMessages; checklist: DashboardJson["checklist"] }) {
  const done = checklist.items.filter((item) => item.done).length;
  return (
    <section data-testid="checklist" className="space-y-3 rounded-md border border-line p-4">
      <h2 className="font-semibold">
        {m["checklist.title"]} ({done}/{checklist.items.length})
      </h2>
      <p className="text-sm">{m["checklist.intro"]}</p>
      <ul className="divide-y divide-line">
        {checklist.items.map((item) => (
          <li key={item.key} data-testid={`checklist-${item.key}`} data-done={item.done} className="flex items-center justify-between gap-3 py-2">
            <span>
              <span aria-hidden="true">{item.done ? "✓ " : "○ "}</span>
              {m[`checklist.${item.key}`]}
            </span>
            {item.done ? (
              <span className="text-sm">{m["checklist.done"]}</span>
            ) : (
              <a href={CHECKLIST_PATHS[item.key]} className="rounded-md border border-line px-3 py-1 text-sm">
                {m["checklist.todo"]}
              </a>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}