"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { apiErrorText, parseApiFailure, type ErrorMessages } from "@/lib/app-ui";
import type { AppMessageKey } from "@/lib/i18n/app-messages";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { isCurrencyCode, tryParseMinor } from "@/lib/money";
import { useHydrated } from "@/lib/use-hydrated";
import type { SelectOption } from "./expense-form";

const INPUT_CLASS =
  "w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent";

/** What the person types: amounts are in major units ("1 500,50"), converted to minor units on submit. */
export interface RateCardFormValues {
  name: string;
  clientId: string;
  cargoCategoryId: string;
  vehicleKindId: string;
  originCountry: string;
  originCity: string;
  destinationCountry: string;
  destinationCity: string;
  currency: string;
  basePrice: string;
  pricePerKm: string;
  pricePerKg: string;
  minPrice: string;
  validFrom: string;
  validTo: string;
}

interface RateCardFormProps {
  variant: "primary" | "link";
  endpoint: string;
  method: "POST" | "PATCH";
  initial: RateCardFormValues;
  clients: readonly SelectOption[];
  categories: readonly SelectOption[];
  kinds: readonly SelectOption[];
  currencies: readonly SelectOption[];
  errors: ErrorMessages;
  labels: Readonly<Record<string, string>>;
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

export function RateCardForm({
  variant,
  endpoint,
  method,
  initial,
  clients,
  categories,
  kinds,
  currencies,
  errors,
  labels,
  testId,
}: RateCardFormProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const t = (key: AppMessageKey): string => labels[key] ?? key;
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<RateCardFormValues>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const set = (name: keyof RateCardFormValues, next: string): void => setValues((current) => ({ ...current, [name]: next }));

  function close(): void {
    setOpen(false);
    setError(null);
    setValues(initial);
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    const fail = (code: string): void => setError(apiErrorText(errors, { code }));

    const name = values.name.trim();
    if (name === "") {
      fail("INVALID_NAME");
      return;
    }
    const originCountry = values.originCountry.trim().toUpperCase();
    const destinationCountry = values.destinationCountry.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(originCountry) || !/^[A-Z]{2}$/.test(destinationCountry)) {
      fail("INVALID_COUNTRY");
      return;
    }
    if (!isCurrencyCode(values.currency)) {
      fail("INVALID_AMOUNT");
      return;
    }
    const currency = values.currency;
    const parse = (text: string): bigint | null => (text.trim() === "" ? 0n : tryParseMinor(text, currency));
    const base = parse(values.basePrice);
    const perKm = parse(values.pricePerKm);
    const perKg = parse(values.pricePerKg);
    const min = parse(values.minPrice);
    if (base === null || perKm === null || perKg === null || min === null || base < 0n || perKm < 0n || perKg < 0n || min < 0n) {
      fail("INVALID_AMOUNT");
      return;
    }
    if (base === 0n && perKm === 0n && perKg === 0n && min === 0n) {
      fail("EMPTY_PRICING");
      return;
    }
    if (values.validFrom !== "" && values.validTo !== "" && values.validTo < values.validFrom) {
      fail("INVALID_RANGE");
      return;
    }

    const body: Record<string, unknown> = {
      name,
      clientId: values.clientId === "" ? null : values.clientId,
      cargoCategoryId: values.cargoCategoryId === "" ? null : values.cargoCategoryId,
      vehicleKindId: values.vehicleKindId === "" ? null : values.vehicleKindId,
      originCountry,
      destinationCountry,
      basePriceMinor: base.toString(),
      pricePerKmMinor: perKm.toString(),
      pricePerKgMinor: perKg.toString(),
      minPriceMinor: min.toString(),
    };
    // A new card only sends what was filled in; an edit also sends the cleared fields so they can be emptied.
    const originCity = values.originCity.trim();
    const destinationCity = values.destinationCity.trim();
    if (method === "PATCH" || originCity !== "") body.originCity = originCity;
    if (method === "PATCH" || destinationCity !== "") body.destinationCity = destinationCity;
    if (method === "PATCH") {
      body.validFrom = values.validFrom === "" ? null : values.validFrom;
      body.validTo = values.validTo === "" ? null : values.validTo;
    } else {
      body.currency = currency;
      if (values.validFrom !== "") body.validFrom = values.validFrom;
      if (values.validTo !== "") body.validTo = values.validTo;
    }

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

  const select = (name: keyof RateCardFormValues, label: string, options: readonly SelectOption[], required: boolean) => {
    const id = `${testId}-${name}`;
    return (
      <label htmlFor={id} className="flex flex-col gap-1 text-sm">
        <span className="font-medium">{label}</span>
        <select id={id} data-testid={id} required={required} value={values[name]} onChange={(event) => set(name, event.target.value)} className={INPUT_CLASS}>
          {required ? null : <option value="">{t("calculator.field.any")}</option>}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
    );
  };

  const input = (
    name: keyof RateCardFormValues,
    label: string,
    extra: { type?: string; inputMode?: "decimal" | "text"; maxLength?: number; wide?: boolean } = {},
  ) => {
    const id = `${testId}-${name}`;
    return (
      <label htmlFor={id} className={`flex flex-col gap-1 text-sm ${extra.wide === true ? "sm:col-span-2" : ""}`}>
        <span className="font-medium">{label}</span>
        <input
          id={id}
          data-testid={id}
          type={extra.type ?? "text"}
          inputMode={extra.inputMode}
          maxLength={extra.maxLength}
          autoComplete="off"
          value={values[name]}
          onChange={(event) => set(name, event.target.value)}
          className={INPUT_CLASS}
        />
      </label>
    );
  };

  return (
    <div data-ready={hydrated ? "true" : "false"} className={variant === "primary" ? "" : "inline-block"}>
      {open ? null : (
        <button type="button" data-testid={`${testId}-open`} className={buttonClass} onClick={() => setOpen(true)}>
          {method === "POST" ? t("calculator.add") : t("common.edit")}
        </button>
      )}
      {open ? (
        <form
          onSubmit={(event) => void submit(event)}
          data-testid={`${testId}-form`}
          className="mt-3 grid gap-3 rounded-2xl border border-line bg-bg p-4 sm:grid-cols-2"
        >
          {input("name", t("calculator.field.name"), { wide: true })}
          <p className="text-sm text-muted sm:col-span-2">{t("calculator.form.scopeHint")}</p>
          {select("clientId", t("calculator.field.client"), clients, false)}
          {select("cargoCategoryId", t("calculator.field.cargoCategory"), categories, false)}
          {select("vehicleKindId", t("calculator.field.vehicleKind"), kinds, false)}
          <div className="hidden sm:block" />
          {input("originCountry", t("calculator.field.originCountry"), { maxLength: 2 })}
          {input("originCity", t("calculator.field.originCity"))}
          {input("destinationCountry", t("calculator.field.destinationCountry"), { maxLength: 2 })}
          {input("destinationCity", t("calculator.field.destinationCity"))}
          {method === "POST" ? (
            select("currency", t("calculator.field.currency"), currencies, true)
          ) : (
            <p className="text-sm text-muted sm:col-span-2" data-testid={`${testId}-currency`}>
              {fillTemplate(t("calculator.field.currencyFixed"), { currency: values.currency })}
            </p>
          )}
          {input("basePrice", t("calculator.field.basePrice"), { inputMode: "decimal" })}
          {input("pricePerKm", t("calculator.field.pricePerKm"), { inputMode: "decimal" })}
          {input("pricePerKg", t("calculator.field.pricePerKg"), { inputMode: "decimal" })}
          {input("minPrice", t("calculator.field.minPrice"), { inputMode: "decimal" })}
          {input("validFrom", t("calculator.field.validFrom"), { type: "date" })}
          {input("validTo", t("calculator.field.validTo"), { type: "date" })}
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
              {pending ? t("common.saving") : t("common.save")}
            </button>
            <button type="button" data-testid={`${testId}-cancel`} onClick={close} className="h-10 rounded-lg border border-line px-4 text-sm hover:border-ink">
              {t("common.cancel")}
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}