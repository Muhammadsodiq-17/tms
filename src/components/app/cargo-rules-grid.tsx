"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiErrorText, parseApiFailure, type ErrorMessages } from "@/lib/app-ui";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { useHydrated } from "@/lib/use-hydrated";

interface GridProps {
  categories: ReadonlyArray<{ id: string; code: string; label: string; isUnrestricted: boolean; isActive: boolean }>;
  kinds: ReadonlyArray<{ id: string; code: string; label: string; isActive: boolean }>;
  /** "categoryId|kindId" for every allowed pair. */
  allowed: readonly string[];
  canEdit: boolean;
  labels: {
    category: string;
    unrestricted: string;
    anyVehicle: string;
    archived: string;
    allowedText: string;
    deniedText: string;
    reset: string;
    resetConfirm: string;
    resetYes: string;
    cancel: string;
  };
  errors: ErrorMessages;
}

export function CargoRulesGrid({ categories, kinds, allowed, canEdit, labels, errors }: GridProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const on = new Set(allowed);

  async function send(body: unknown, key: string): Promise<void> {
    setError(null);
    setBusy(key);
    try {
      const response = await fetch("/api/cargo/rules", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (response.ok) {
        setConfirming(false);
        router.refresh();
        return;
      }
      let data: unknown = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }
      setError(apiErrorText(errors, parseApiFailure(data)));
    } catch {
      setError(apiErrorText(errors, { code: "NETWORK" }));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4" data-testid="cargo-rules" data-ready={hydrated ? "true" : "false"}>
      <div className="overflow-x-auto rounded-2xl border border-line bg-surface" data-testid="rules-scroll">
        <table className="min-w-full text-sm" data-testid="rules-grid">
          <thead>
            <tr className="border-b border-line">
              <th scope="col" className="sticky left-0 bg-surface px-4 py-3 text-left font-semibold">
                {labels.category}
              </th>
              {kinds.map((kind) => (
                <th key={kind.id} scope="col" data-testid={`kind-${kind.code}`} className="px-3 py-3 text-center font-medium">
                  {kind.label}
                  {kind.isActive ? null : <span className="block text-xs text-muted">{labels.archived}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {categories.map((category) => (
              <tr key={category.id} data-testid={`row-${category.code}`} className={`border-b border-line last:border-b-0 ${category.isActive ? "" : "opacity-60"}`}>
                <th scope="row" className="sticky left-0 bg-surface px-4 py-3 text-left font-medium">
                  {category.label}
                  {category.isActive ? null : <span className="ml-2 text-xs text-muted">{labels.archived}</span>}
                  {category.isUnrestricted ? <span className="ml-2 rounded-full border border-line px-2 py-0.5 text-xs text-muted">{labels.unrestricted}</span> : null}
                </th>
                {category.isUnrestricted ? (
                  <td colSpan={Math.max(kinds.length, 1)} className="px-3 py-3 text-center text-muted" data-testid={`any-${category.code}`}>
                    {labels.anyVehicle}
                  </td>
                ) : (
                  kinds.map((kind) => {
                    const key = `${category.id}|${kind.id}`;
                    const isOn = on.has(key);
                    const text = fillTemplate(isOn ? labels.allowedText : labels.deniedText, { category: category.label, kind: kind.label });
                    return (
                      <td key={kind.id} className="px-3 py-2 text-center">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isOn}
                          aria-label={text}
                          title={text}
                          data-testid={`cell-${category.code}-${kind.code}`}
                          disabled={!canEdit || busy !== null}
                          onClick={() => void send({ changes: [{ categoryId: category.id, kindId: kind.id, allowed: !isOn }] }, key)}
                          className={
                            isOn
                              ? "h-9 w-14 rounded-full border border-transparent bg-accent text-accent-ink disabled:opacity-60"
                              : "h-9 w-14 rounded-full border border-line bg-bg text-muted disabled:opacity-60"
                          }
                        >
                          <span aria-hidden="true">{isOn ? "✓" : "—"}</span>
                        </button>
                      </td>
                    );
                  })
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {error === null ? null : (
        <p role="alert" data-testid="rules-error" className="rounded-lg border border-line bg-surface px-3 py-2 text-sm">
          {error}
        </p>
      )}

      {canEdit ? (
        confirming ? (
          <div className="space-y-3 rounded-2xl border border-line bg-surface p-4" data-testid="reset-confirm">
            <p className="text-sm">{labels.resetConfirm}</p>
            <div className="flex gap-3">
              <button
                type="button"
                data-testid="reset-yes"
                disabled={busy !== null}
                onClick={() => void send({ reset: "defaults" }, "reset")}
                className="h-10 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink hover:brightness-95 disabled:opacity-60"
              >
                {labels.resetYes}
              </button>
              <button type="button" data-testid="reset-cancel" onClick={() => setConfirming(false)} className="h-10 rounded-lg border border-line px-4 text-sm hover:border-ink">
                {labels.cancel}
              </button>
            </div>
          </div>
        ) : (
          <button type="button" data-testid="reset-open" onClick={() => setConfirming(true)} className="text-sm font-medium text-muted underline underline-offset-2 hover:text-ink">
            {labels.reset}
          </button>
        )
      ) : null}
    </div>
  );
}