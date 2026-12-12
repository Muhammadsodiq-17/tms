"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { apiErrorText, parseApiFailure, type ErrorMessages } from "@/lib/app-ui";
import { isCurrencyCode, tryParseMinor } from "@/lib/money";
import { useHydrated } from "@/lib/use-hydrated";

const INPUT_CLASS =
  "w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent";

export interface SelectOption {
  readonly value: string;
  readonly label: string;
}

/** What the person types: the amount is in major units ("1 500,50"), converted to minor units on submit. */
export interface ExpenseFormValues {
  category: string;
  amount: string;
  currency: string;
  incurredAt: string;
  description: string;
  vehicleId: string;
  driverId: string;
}

export interface ExpenseFormLabels {
  open: string;
  category: string;
  amount: string;
  currency: string;
  date: string;
  description: string;
  vehicle: string;
  driver: string;
  none: string;
  save: string;
  saving: string;
  cancel: string;
}

interface ExpenseFormProps {
  variant: "primary" | "link";
  endpoint: string;
  method: "POST" | "PATCH";
  initial: ExpenseFormValues;
  /** Only used when creating: links the new expense to this order. */
  orderId: string | null;
  categories: readonly SelectOption[];
  currencies: readonly SelectOption[];
  vehicles: readonly SelectOption[];
  drivers: readonly SelectOption[];
  errors: ErrorMessages;
  labels: ExpenseFormLabels;
  testId: string;
}

async function failureText(response: Response, errors: ErrorMessages): Promise<string> {
  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  return apiErrorText(errors, parseApiFailure(data));
}

export function ExpenseForm({
  variant,
  endpoint,
  method,
  initial,
  orderId,
  categories,
  currencies,
  vehicles,
  drivers,
  errors,
  labels,
  testId,
}: ExpenseFormProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<ExpenseFormValues>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const set = (name: keyof ExpenseFormValues, next: string): void => setValues((current) => ({ ...current, [name]: next }));

  function close(): void {
    setOpen(false);
    setError(null);
    setValues(initial);
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    const amountMinor = isCurrencyCode(values.currency) ? tryParseMinor(values.amount, values.currency) : null;
    if (amountMinor === null || amountMinor <= 0n) {
      setError(apiErrorText(errors, { code: "INVALID_AMOUNT" }));
      return;
    }
    const body: Record<string, unknown> = {
      category: values.category,
      amountMinor: amountMinor.toString(),
      currency: values.currency,
      incurredAt: values.incurredAt,
      description: values.description.trim(),
      vehicleId: values.vehicleId === "" ? null : values.vehicleId,
      driverId: values.driverId === "" ? null : values.driverId,
    };
    if (method === "POST" && orderId !== null) body.orderId = orderId;

    setPending(true);
    try {
      const response = await fetch(endpoint, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (response.ok) {
        setOpen(false);
        if (method === "POST") setValues(initial);
        router.refresh();
        return;
      }
      setError(await failureText(response, errors));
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

  const select = (name: keyof ExpenseFormValues, label: string, options: readonly SelectOption[], required: boolean) => {
    const id = `${testId}-${name}`;
    return (
      <label htmlFor={id} className="flex flex-col gap-1 text-sm">
        <span className="font-medium">{label}</span>
        <select
          id={id}
          data-testid={id}
          required={required}
          value={values[name]}
          onChange={(event) => set(name, event.target.value)}
          className={INPUT_CLASS}
        >
          {required ? null : <option value="">{labels.none}</option>}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
    );
  };

  return (
    <div data-ready={hydrated ? "true" : "false"} className={variant === "primary" ? "" : "inline-block"}>
      {open ? null : (
        <button type="button" data-testid={`${testId}-open`} className={buttonClass} onClick={() => setOpen(true)}>
          {labels.open}
        </button>
      )}
      {open ? (
        <form
          onSubmit={(event) => void submit(event)}
          data-testid={`${testId}-form`}
          className="mt-3 grid gap-3 rounded-2xl border border-line bg-bg p-4 sm:grid-cols-2"
        >
          {select("category", labels.category, categories, true)}
          <label htmlFor={`${testId}-amount`} className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{labels.amount}</span>
            <input
              id={`${testId}-amount`}
              data-testid={`${testId}-amount`}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              required
              value={values.amount}
              onChange={(event) => set("amount", event.target.value)}
              className={INPUT_CLASS}
            />
          </label>
          {select("currency", labels.currency, currencies, true)}
          <label htmlFor={`${testId}-incurredAt`} className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{labels.date}</span>
            <input
              id={`${testId}-incurredAt`}
              data-testid={`${testId}-incurredAt`}
              type="date"
              required
              value={values.incurredAt}
              onChange={(event) => set("incurredAt", event.target.value)}
              className={INPUT_CLASS}
            />
          </label>
          {select("vehicleId", labels.vehicle, vehicles, false)}
          {select("driverId", labels.driver, drivers, false)}
          <label htmlFor={`${testId}-description`} className="flex flex-col gap-1 text-sm sm:col-span-2">
            <span className="font-medium">{labels.description}</span>
            <textarea
              id={`${testId}-description`}
              data-testid={`${testId}-description`}
              rows={3}
              maxLength={500}
              value={values.description}
              onChange={(event) => set("description", event.target.value)}
              className={INPUT_CLASS}
            />
          </label>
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

interface DeleteExpenseButtonProps {
  endpoint: string;
  errors: ErrorMessages;
  labels: { delete: string; ask: string; cancel: string };
  testId: string;
}

/** Two clicks: "Delete" asks "Delete it?", the second click sends the request. */
export function DeleteExpenseButton({ endpoint, errors, labels, testId }: DeleteExpenseButtonProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [asking, setAsking] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove(): Promise<void> {
    setError(null);
    setPending(true);
    try {
      const response = await fetch(endpoint, { method: "DELETE" });
      if (response.ok) {
        router.refresh();
        return;
      }
      setError(await failureText(response, errors));
      setAsking(false);
    } catch {
      setError(apiErrorText(errors, { code: "NETWORK" }));
      setAsking(false);
    } finally {
      setPending(false);
    }
  }

  return (
    <div data-ready={hydrated ? "true" : "false"} className="inline-flex flex-col gap-1">
      {asking ? (
        <span className="flex items-center gap-3 text-sm">
          <span>{labels.ask}</span>
          <button
            type="button"
            data-testid={`${testId}-confirm`}
            disabled={pending}
            onClick={() => void remove()}
            className="font-semibold text-red-700 underline underline-offset-2 disabled:opacity-60 dark:text-red-300"
          >
            {labels.delete}
          </button>
          <button type="button" data-testid={`${testId}-cancel`} onClick={() => setAsking(false)} className="text-muted underline underline-offset-2 hover:text-ink">
            {labels.cancel}
          </button>
        </span>
      ) : (
        <button
          type="button"
          data-testid={`${testId}-open`}
          onClick={() => setAsking(true)}
          className="text-sm font-medium text-muted underline underline-offset-2 hover:text-ink"
        >
          {labels.delete}
        </button>
      )}
      {error === null ? null : (
        <p role="alert" data-testid={`${testId}-error`} className="text-sm">
          {error}
        </p>
      )}
    </div>
  );
}