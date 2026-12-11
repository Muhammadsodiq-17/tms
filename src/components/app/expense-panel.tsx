"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { apiErrorText, parseApiFailure, type ErrorMessages } from "@/lib/app-ui";
import { buildExpenseBody, type ExpenseFormValues } from "@/lib/expense-ui";
import { useHydrated } from "@/lib/use-hydrated";

interface Option {
  value: string;
  label: string;
}

interface ExpenseFormProps {
  buttonLabel: string;
  variant: "primary" | "link";
  endpoint: string;
  method: "POST" | "PATCH";
  initial: ExpenseFormValues;
  categories: readonly Option[];
  currencies: readonly string[];
  orders: readonly Option[];
  vehicles: readonly Option[];
  drivers: readonly Option[];
  errors: ErrorMessages;
  labels: {
    save: string;
    saving: string;
    cancel: string;
    category: string;
    amount: string;
    currency: string;
    incurredAt: string;
    description: string;
    order: string;
    vehicle: string;
    driver: string;
    none: string;
  };
  testId: string;
}

const INPUT_CLASS =
  "w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent";

async function readFailure(response: Response): Promise<string> {
  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  return JSON.stringify(parseApiFailure(data));
}

export function ExpenseForm(props: ExpenseFormProps) {
  const { initial, errors, labels, testId } = props;
  const router = useRouter();
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<ExpenseFormValues>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const set = (name: keyof ExpenseFormValues, next: string): void =>
    setValues((current) => ({ ...current, [name]: next }));

  function close(): void {
    setOpen(false);
    setError(null);
    setValues(initial);
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    const built = buildExpenseBody(values);
    if (!built.ok) {
      setError(apiErrorText(errors, { code: built.code }));
      return;
    }
    setPending(true);
    try {
      const response = await fetch(props.endpoint, {
        method: props.method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(built.body),
      });
      if (response.ok) {
        setOpen(false);
        if (props.method === "POST") setValues(initial);
        router.refresh();
        return;
      }
      setError(apiErrorText(errors, JSON.parse(await readFailure(response))));
    } catch {
      setError(apiErrorText(errors, { code: "NETWORK" }));
    } finally {
      setPending(false);
    }
  }

  const buttonClass =
    props.variant === "primary"
      ? "h-11 rounded-lg bg-accent px-5 font-semibold text-accent-ink hover:brightness-95"
      : "text-sm font-medium text-muted underline underline-offset-2 hover:text-ink";

  const select = (name: keyof ExpenseFormValues, options: readonly Option[], withNone: boolean) => (
    <select
      id={`${testId}-${name}`}
      data-testid={`${testId}-${name}`}
      value={values[name]}
      onChange={(event) => set(name, event.target.value)}
      className={INPUT_CLASS}
    >
      {withNone ? <option value="">{labels.none}</option> : null}
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );

  const field = (name: keyof ExpenseFormValues, label: string, control: React.ReactNode, wide = false) => (
    <label key={name} htmlFor={`${testId}-${name}`} className={`flex flex-col gap-1 text-sm ${wide ? "sm:col-span-2" : ""}`}>
      <span className="font-medium">{label}</span>
      {control}
    </label>
  );

  return (
    <div data-ready={hydrated ? "true" : "false"} className={props.variant === "primary" ? "" : "inline-block"}>
      {open ? null : (
        <button type="button" data-testid={`${testId}-open`} className={buttonClass} onClick={() => setOpen(true)}>
          {props.buttonLabel}
        </button>
      )}
      {open ? (
        <form
          onSubmit={(event) => void submit(event)}
          data-testid={`${testId}-form`}
          className="mt-3 grid gap-3 rounded-2xl border border-line bg-bg p-4 sm:grid-cols-2"
        >
          {field("category", labels.category, select("category", props.categories, false))}
          {field(
            "amount",
            labels.amount,
            <input
              id={`${testId}-amount`}
              data-testid={`${testId}-amount`}
              type="text"
              inputMode="decimal"
              required
              maxLength={32}
              value={values.amount}
              onChange={(event) => set("amount", event.target.value)}
              className={INPUT_CLASS}
            />,
          )}
          {field("currency", labels.currency, select("currency", props.currencies.map((code) => ({ value: code, label: code })), false))}
          {field(
            "incurredAt",
            labels.incurredAt,
            <input
              id={`${testId}-incurredAt`}
              data-testid={`${testId}-incurredAt`}
              type="date"
              required
              value={values.incurredAt}
              onChange={(event) => set("incurredAt", event.target.value)}
              className={INPUT_CLASS}
            />,
          )}
          {field("orderId", labels.order, select("orderId", props.orders, true))}
          {field("vehicleId", labels.vehicle, select("vehicleId", props.vehicles, true))}
          {field("driverId", labels.driver, select("driverId", props.drivers, true))}
          {field(
            "description",
            labels.description,
            <textarea
              id={`${testId}-description`}
              data-testid={`${testId}-description`}
              rows={3}
              maxLength={500}
              value={values.description}
              onChange={(event) => set("description", event.target.value)}
              className={INPUT_CLASS}
            />,
            true,
          )}
          {error === null ? null : (
            <p role="alert" data-testid={`${testId}-error`} className="rounded-lg border border-line bg-surface px-3 py-2 text-sm sm:col-span-2">
              {error}
            </p>
          )}
          <div className="flex gap-3 sm:col-span-2">
            <button
              type="submit"
              data-testid={`${testId}-submit`}
              disabled={pending}
              className="h-10 rounded-lg bg-accent px-5 text-sm font-semibold text-accent-ink hover:brightness-95 disabled:opacity-60"
            >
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

export function DeleteExpenseButton({
  endpoint,
  label,
  confirmText,
  errors,
  testId,
}: {
  endpoint: string;
  label: string;
  confirmText: string;
  errors: ErrorMessages;
  testId: string;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function remove(): Promise<void> {
    if (!window.confirm(confirmText)) return;
    setError(null);
    setPending(true);
    try {
      const response = await fetch(endpoint, { method: "DELETE" });
      if (response.ok) {
        router.refresh();
        return;
      }
      setError(apiErrorText(errors, JSON.parse(await readFailure(response))));
    } catch {
      setError(apiErrorText(errors, { code: "NETWORK" }));
    } finally {
      setPending(false);
    }
  }

  return (
    <span data-ready={hydrated ? "true" : "false"} className="inline-flex flex-col gap-1">
      <button
        type="button"
        data-testid={testId}
        disabled={pending}
        onClick={() => void remove()}
        className="text-sm font-medium text-red-700 underline underline-offset-2 hover:brightness-90 disabled:opacity-60 dark:text-red-300"
      >
        {label}
      </button>
      {error === null ? null : (
        <span role="alert" className="text-xs text-muted">
          {error}
        </span>
      )}
    </span>
  );
}