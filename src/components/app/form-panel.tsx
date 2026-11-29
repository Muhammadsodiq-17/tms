"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import {
  apiErrorText,
  fieldsToBody,
  parseApiFailure,
  type ErrorMessages,
  type FormField,
  type FormValues,
} from "@/lib/app-ui";
import { useHydrated } from "@/lib/use-hydrated";

interface FormPanelProps {
  buttonLabel: string;
  variant: "primary" | "link";
  endpoint: string;
  method: "POST" | "PATCH";
  fields: readonly FormField[];
  initial: FormValues;
  errors: ErrorMessages;
  labels: { save: string; saving: string; cancel: string };
  testId: string;
}

const INPUT_CLASS =
  "w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent";

function inputType(field: FormField): string {
  if (field.kind === "tel") return "tel";
  if (field.kind === "email") return "email";
  if (field.kind === "number") return "number";
  if (field.kind === "date") return "date";
  return "text";
}

export function FormPanel({ buttonLabel, variant, endpoint, method, fields, initial, errors, labels, testId }: FormPanelProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  function close(): void {
    setOpen(false);
    setError(null);
    setValues(initial);
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      const response = await fetch(endpoint, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(fieldsToBody(fields, values)),
      });
      if (response.ok) {
        setOpen(false);
        if (method === "POST") setValues(initial);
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

  const buttonClass =
    variant === "primary"
      ? "h-11 rounded-lg bg-accent px-5 font-semibold text-accent-ink hover:brightness-95"
      : "text-sm font-medium text-muted underline underline-offset-2 hover:text-ink";

  return (
    <div data-ready={hydrated ? "true" : "false"} className={variant === "primary" ? "" : "inline-block"}>
      {open ? null : (
        <button type="button" data-testid={`${testId}-open`} className={buttonClass} onClick={() => setOpen(true)}>
          {buttonLabel}
        </button>
      )}
      {open ? (
        <form
          onSubmit={(event) => void submit(event)}
          data-testid={`${testId}-form`}
          className="mt-3 grid gap-3 rounded-2xl border border-line bg-bg p-4 sm:grid-cols-2"
        >
          {fields.map((field) => {
            const id = `${testId}-${field.name}`;
            const value = values[field.name] ?? "";
            const onChange = (next: string): void => setValues((current) => ({ ...current, [field.name]: next }));
            return (
              <label key={field.name} htmlFor={id} className={`flex flex-col gap-1 text-sm ${field.kind === "textarea" ? "sm:col-span-2" : ""}`}>
                <span className="font-medium">{field.label}</span>
                {field.kind === "textarea" ? (
                  <textarea id={id} data-testid={id} rows={3} maxLength={field.maxLength} value={value} onChange={(event) => onChange(event.target.value)} className={INPUT_CLASS} />
                ) : field.kind === "select" ? (
                  <select id={id} data-testid={id} required={field.required} value={value} onChange={(event) => onChange(event.target.value)} className={INPUT_CLASS}>
                    {field.required === true && value === "" ? <option value="" /> : null}
                    {(field.options ?? []).map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id={id}
                    data-testid={id}
                    type={inputType(field)}
                    step={field.kind === "number" ? (field.step ?? "1") : undefined}
                    min={field.kind === "number" ? 0 : undefined}
                    maxLength={field.maxLength}
                    required={field.required}
                    value={value}
                    onChange={(event) => onChange(event.target.value)}
                    className={INPUT_CLASS}
                  />
                )}
              </label>
            );
          })}
          {error === null ? null : (
            <p role="alert" data-testid={`${testId}-error`} className="rounded-lg border border-line bg-surface px-3 py-2 text-sm sm:col-span-2">
              {error}
            </p>
          )}
          <div className="flex gap-3 sm:col-span-2">
            <button type="submit" data-testid={`${testId}-submit`} disabled={pending} className="h-10 rounded-lg bg-accent px-5 text-sm font-semibold text-accent-ink hover:brightness-95 disabled:opacity-60">
              {pending ? labels.saving : labels.save}
            </button>
            <button type="button" data-testid={`${testId}-cancel`} onClick={close} className="h-10 rounded-lg border border-line px-4 text-sm hover:border-ink">
              {labels.cancel}
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}