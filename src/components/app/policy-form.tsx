"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { apiErrorText, parseApiFailure, type ErrorMessages } from "@/lib/app-ui";
import { useHydrated } from "@/lib/use-hydrated";

interface PolicyFormProps {
  initial: { mode: string; warnDaysBeforeExpiry: number; requiredTypes: readonly string[] };
  modes: ReadonlyArray<{ value: string; label: string; text: string }>;
  types: ReadonlyArray<{ value: string; label: string }>;
  canEdit: boolean;
  labels: { modeTitle: string; warnDays: string; requiredTypes: string; save: string; saving: string; saved: string };
  errors: ErrorMessages;
}

export function PolicyForm({ initial, modes, types, canEdit, labels, errors }: PolicyFormProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [mode, setMode] = useState(initial.mode);
  const [warnDays, setWarnDays] = useState(String(initial.warnDaysBeforeExpiry));
  const [required, setRequired] = useState<string[]>([...initial.requiredTypes]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function toggleType(type: string): void {
    setSaved(false);
    setRequired((current) => (current.includes(type) ? current.filter((entry) => entry !== type) : [...current, type]));
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    setSaved(false);
    setPending(true);
    const days = Number(warnDays);
    try {
      const response = await fetch("/api/documents/policy", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode, warnDaysBeforeExpiry: warnDays.trim() !== "" && Number.isFinite(days) ? days : warnDays, requiredTypes: required }),
      });
      if (response.ok) {
        setSaved(true);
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
    <form
      onSubmit={(event) => void submit(event)}
      data-testid="policy-form"
      data-ready={hydrated ? "true" : "false"}
      className="space-y-5 rounded-2xl border border-line bg-surface p-5"
    >
      <fieldset className="space-y-3" disabled={!canEdit}>
        <legend className="text-lg font-semibold">{labels.modeTitle}</legend>
        {modes.map((option) => (
          <label key={option.value} className={`flex cursor-pointer gap-3 rounded-xl border p-3 ${mode === option.value ? "border-accent bg-bg" : "border-line"}`}>
            <input
              type="radio"
              name="mode"
              value={option.value}
              checked={mode === option.value}
              data-testid={`mode-${option.value}`}
              onChange={() => {
                setMode(option.value);
                setSaved(false);
              }}
              className="mt-1"
            />
            <span>
              <span className="block font-medium">{option.label}</span>
              <span className="block text-sm text-muted">{option.text}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <fieldset className="space-y-3" disabled={!canEdit}>
        <legend className="text-lg font-semibold">{labels.requiredTypes}</legend>
        <div className="flex flex-wrap gap-3">
          {types.map((type) => (
            <label key={type.value} className="flex cursor-pointer items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm">
              <input type="checkbox" checked={required.includes(type.value)} data-testid={`type-${type.value}`} onChange={() => toggleType(type.value)} />
              {type.label}
            </label>
          ))}
        </div>
      </fieldset>

      <label className="flex max-w-xs flex-col gap-1 text-sm">
        <span className="font-medium">{labels.warnDays}</span>
        <input
          type="number"
          min={0}
          max={365}
          step={1}
          value={warnDays}
          disabled={!canEdit}
          data-testid="warn-days"
          onChange={(event) => {
            setWarnDays(event.target.value);
            setSaved(false);
          }}
          className="h-10 rounded-lg border border-line bg-bg px-3 text-ink focus:outline-none focus:ring-2 focus:ring-accent"
        />
      </label>

      {error === null ? null : (
        <p role="alert" data-testid="policy-error" className="rounded-lg border border-line bg-bg px-3 py-2 text-sm">
          {error}
        </p>
      )}
      {saved ? (
        <p role="status" data-testid="policy-saved" className="text-sm text-muted">
          {labels.saved}
        </p>
      ) : null}
      {canEdit ? (
        <button type="submit" data-testid="policy-save" disabled={pending} className="h-11 rounded-lg bg-accent px-5 font-semibold text-accent-ink hover:brightness-95 disabled:opacity-60">
          {pending ? labels.saving : labels.save}
        </button>
      ) : null}
    </form>
  );
}