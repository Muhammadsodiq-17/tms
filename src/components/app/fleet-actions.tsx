"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { apiErrorText, parseApiFailure, type ErrorMessages } from "@/lib/app-ui";
import { useHydrated } from "@/lib/use-hydrated";

function useApiAction(errors: ErrorMessages) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function run(endpoint: string, method: "PUT" | "PATCH" | "DELETE", body?: unknown): Promise<void> {
    setError(null);
    setPending(true);
    try {
      const response = await fetch(endpoint, {
        method,
        headers: body === undefined ? undefined : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (response.ok) {
        router.refresh();
        return;
      }
      const data: unknown = await response.json().catch(() => null);
      setError(apiErrorText(errors, parseApiFailure(data)));
    } catch {
      setError(apiErrorText(errors, { code: "NETWORK" }));
    } finally {
      setPending(false);
    }
  }

  return { run, error, pending };
}

interface ActionButtonProps {
  endpoint: string;
  method: "PATCH" | "DELETE";
  body?: unknown;
  label: string;
  confirmText?: string;
  errors: ErrorMessages;
  testId: string;
}

export function ActionButton({ endpoint, method, body, label, confirmText, errors, testId }: ActionButtonProps) {
  const hydrated = useHydrated();
  const { run, error, pending } = useApiAction(errors);

  function click(): void {
    if (confirmText !== undefined && !window.confirm(confirmText)) return;
    void run(endpoint, method, body);
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        data-testid={testId}
        disabled={!hydrated || pending}
        onClick={click}
        className="text-sm font-medium text-muted underline underline-offset-2 hover:text-ink disabled:opacity-60"
      >
        {label}
      </button>
      {error === null ? null : (
        <span role="alert" className="text-sm">
          {error}
        </span>
      )}
    </span>
  );
}

interface PercentFormProps {
  initial: number;
  label: string;
  saveLabel: string;
  errors: ErrorMessages;
}

export function PercentForm({ initial, label, saveLabel, errors }: PercentFormProps) {
  const hydrated = useHydrated();
  const { run, error, pending } = useApiAction(errors);
  const [value, setValue] = useState(String(initial));

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void run("/api/fuel/settings", "PUT", { percent: Number(value) });
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">{label}</span>
        <input
          type="number"
          min={5}
          max={200}
          required
          value={value}
          data-testid="fuel-threshold"
          onChange={(event) => setValue(event.target.value)}
          className="h-10 w-28 rounded-lg border border-line bg-bg px-3 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent"
        />
      </label>
      <button
        type="submit"
        data-testid="fuel-threshold-save"
        disabled={!hydrated || pending}
        className="h-10 rounded-lg border border-line px-4 text-sm hover:border-ink disabled:opacity-60"
      >
        {saveLabel}
      </button>
      {error === null ? null : (
        <p role="alert" className="text-sm">
          {error}
        </p>
      )}
    </form>
  );
}