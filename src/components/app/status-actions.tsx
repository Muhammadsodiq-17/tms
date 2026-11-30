"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiErrorText, parseApiFailure, type ErrorMessages } from "@/lib/app-ui";
import { useHydrated } from "@/lib/use-hydrated";

interface StatusActionsProps {
  orderId: string;
  actions: ReadonlyArray<{ status: string; label: string }>;
  labels: { reason: string; confirmCancel: string };
  errors: ErrorMessages;
}

export function StatusActions({ orderId, actions, labels, errors }: StatusActionsProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [reason, setReason] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(status: string): Promise<void> {
    setError(null);
    setPending(true);
    try {
      const response = await fetch(`/api/orders/${orderId}/status`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(status === "CANCELLED" ? { status, reason } : { status }),
      });
      if (response.ok) {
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
      setPending(false);
    }
  }

  return (
    <section data-testid="status-actions" data-ready={hydrated ? "true" : "false"} className="space-y-3">
      <div className="flex flex-wrap gap-3">
        {actions.map((action) =>
          action.status === "CANCELLED" ? (
            <button key={action.status} type="button" data-testid="status-CANCELLED" disabled={pending} onClick={() => setCancelling(true)} className="h-10 rounded-lg border border-line px-4 text-sm hover:border-ink">
              {action.label}
            </button>
          ) : (
            <button key={action.status} type="button" data-testid={`status-${action.status}`} disabled={pending} onClick={() => void send(action.status)} className="h-10 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink hover:brightness-95 disabled:opacity-60">
              {action.label}
            </button>
          ),
        )}
      </div>
      {cancelling ? (
        <div className="space-y-2 rounded-xl border border-line bg-bg p-3" data-testid="cancel-box">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{labels.reason}</span>
            <input data-testid="cancel-reason" value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} className="rounded-lg border border-line bg-surface px-3 py-2 text-sm" />
          </label>
          <button type="button" data-testid="cancel-confirm" disabled={pending} onClick={() => void send("CANCELLED")} className="h-10 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-60">
            {labels.confirmCancel}
          </button>
        </div>
      ) : null}
      {error === null ? null : (
        <p role="alert" data-testid="status-error" className="rounded-lg border border-line bg-bg px-3 py-2 text-sm">
          {error}
        </p>
      )}
    </section>
  );
}