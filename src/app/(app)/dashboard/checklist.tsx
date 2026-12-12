import { useEffect, useState } from "react";
import type { ReportMessages } from "@/lib/i18n/report-messages";
import { CHECKLIST_PATHS, type DashboardJson } from "@/lib/reports/types";
import type { OnboardingStatus } from "@/server/onboarding/service";

const ENDPOINT = "/api/onboarding/demo";
const ERROR_KEYS = {
  DEMO_IN_USE: "checklist.demoInUse",
  DEMO_SETUP_MISSING: "checklist.demoSetup",
  DEMO_PLAN_LIMIT: "checklist.demoLimit",
} as const;
const BUTTON = "h-11 rounded-md border border-line px-4 text-sm font-semibold disabled:opacity-50";

export function Checklist({ m, checklist }: { m: ReportMessages; checklist: DashboardJson["checklist"] }) {
  const [status, setStatus] = useState<OnboardingStatus | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(ENDPOINT, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (response.ok) setStatus(((await response.json()) as { onboarding: OnboardingStatus }).onboarding);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  const items = status?.steps ?? checklist.items.map((item) => ({ id: item.key, done: item.done }));
  const complete = status?.complete ?? checklist.complete;
  const hasDemo = status?.hasDemo ?? false;
  if (complete && !hasDemo) return null;

  async function changeDemo(method: "POST" | "DELETE"): Promise<void> {
    setPending(true);
    setError(null);
    const response = await fetch(ENDPOINT, { method }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as { error?: { code?: string } } | null | undefined;
    const code = body?.error?.code;
    if (response?.ok || code === "DEMO_EXISTS") {
      window.location.reload();
      return;
    }
    const key = code !== undefined && code in ERROR_KEYS ? ERROR_KEYS[code as keyof typeof ERROR_KEYS] : null;
    setError(key !== null ? m[key] : response?.status === 403 ? m["access.denied"] : m.error);
    setPending(false);
  }

  return (
    <section data-testid="checklist" className="space-y-3 rounded-md border border-line p-4">
      <h2 className="font-semibold">
        {m["checklist.title"]} ({items.filter((item) => item.done).length}/{items.length})
      </h2>
      <p className="text-sm">{m["checklist.intro"]}</p>
      <ul className="divide-y divide-line">
        {items.map((item) => (
          <li key={item.id} data-testid={`checklist-${item.id}`} data-done={item.done} className="flex items-center justify-between gap-3 py-2">
            <span>
              <span aria-hidden="true">{item.done ? "✓ " : "○ "}</span>
              {m[`checklist.${item.id}`]}
            </span>
            {item.done ? (
              <span className="text-sm">{m["checklist.done"]}</span>
            ) : (
              <a href={CHECKLIST_PATHS[item.id]} className="flex min-h-11 items-center rounded-md border border-line px-3 text-sm">
                {m["checklist.todo"]}
              </a>
            )}
          </li>
        ))}
      </ul>
      {status === null ? null : (
        <div className="space-y-2">
          <p className="text-sm text-muted">{m["checklist.demoNote"]}</p>
          <button
            type="button"
            data-testid={hasDemo ? "demo-remove" : "demo-add"}
            disabled={pending}
            onClick={() => void changeDemo(hasDemo ? "DELETE" : "POST")}
            className={BUTTON}
          >
            {hasDemo ? m["checklist.demoRemove"] : m["checklist.demoAdd"]}
          </button>
          {error === null ? null : (
            <p role="alert" className="text-sm">
              {error}
            </p>
          )}
        </div>
      )}
    </section>
  );
}