"use client";

import { useState, type FormEvent } from "react";
import { apiErrorText, parseApiFailure, type ErrorMessages } from "@/lib/app-ui";
import type { AppMessageKey } from "@/lib/i18n/app-messages";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import type { AppLocale } from "@/lib/i18n/locales";
import { formatMoney, isCurrencyCode } from "@/lib/money";
import { useHydrated } from "@/lib/use-hydrated";
import type { SelectOption } from "./expense-form";

const INPUT_CLASS =
  "w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent";
const KM_PATTERN = /^[0-9]{1,6}(?:\.[0-9]{1,3})?$/;
const MAX_WEIGHT_KG = 100_000_000;

interface EstimateView {
  breakdown: {
    currency: string;
    baseMinor: string;
    distanceMinor: string;
    weightMinor: string;
    subtotalMinor: string;
    minPriceMinor: string;
    minimumApplied: boolean;
    totalMinor: string;
  };
  card: { name: string };
  eligibleCards: number;
  distanceMeters: number;
  distanceSource: "ROUTING" | "MANUAL";
  priceDate: string;
}

interface EstimateValues {
  weightKg: string;
  mode: "manual" | "points";
  distanceKm: string;
  originLat: string;
  originLng: string;
  destinationLat: string;
  destinationLng: string;
  clientId: string;
  cargoCategoryId: string;
  vehicleKindId: string;
  originCountry: string;
  originCity: string;
  destinationCountry: string;
  destinationCity: string;
  currency: string;
  date: string;
}

interface EstimateFormProps {
  locale: AppLocale;
  /** YYYY-MM-DD, the default price date. */
  today: string;
  clients: readonly SelectOption[];
  categories: readonly SelectOption[];
  kinds: readonly SelectOption[];
  currencies: readonly SelectOption[];
  errors: ErrorMessages;
  labels: Readonly<Record<string, string>>;
  testId: string;
}

function coordinate(text: string, limit: number): number | null {
  const normalized = text.trim().replace(",", ".");
  if (normalized === "") return null;
  const value = Number(normalized);
  return Number.isFinite(value) && Math.abs(value) <= limit ? value : null;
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

export function EstimateForm({ locale, today, clients, categories, kinds, currencies, errors, labels, testId }: EstimateFormProps) {
  const hydrated = useHydrated();
  const t = (key: AppMessageKey): string => labels[key] ?? key;
  const [values, setValues] = useState<EstimateValues>({
    weightKg: "",
    mode: "manual",
    distanceKm: "",
    originLat: "",
    originLng: "",
    destinationLat: "",
    destinationLng: "",
    clientId: "",
    cargoCategoryId: "",
    vehicleKindId: "",
    originCountry: "UZ",
    originCity: "",
    destinationCountry: "UZ",
    destinationCity: "",
    currency: "",
    date: today,
  });
  const [result, setResult] = useState<EstimateView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const set = (name: keyof EstimateValues, next: string): void => setValues((current) => ({ ...current, [name]: next }));

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    const fail = (code: string): void => {
      setResult(null);
      setError(apiErrorText(errors, { code }));
    };

    const weight = values.weightKg.trim();
    if (!/^[1-9][0-9]{0,8}$/.test(weight) || Number(weight) > MAX_WEIGHT_KG) {
      fail("INVALID_WEIGHT");
      return;
    }
    const body: Record<string, unknown> = { weightKg: Number(weight) };

    if (values.mode === "manual") {
      const km = values.distanceKm.trim().replace(",", ".");
      if (!KM_PATTERN.test(km)) {
        fail("INVALID_DISTANCE");
        return;
      }
      body.distanceKm = km;
    } else {
      const originLat = coordinate(values.originLat, 90);
      const originLng = coordinate(values.originLng, 180);
      const destinationLat = coordinate(values.destinationLat, 90);
      const destinationLng = coordinate(values.destinationLng, 180);
      if (originLat === null || originLng === null || destinationLat === null || destinationLng === null) {
        fail("INVALID_POINT");
        return;
      }
      body.origin = { lat: originLat, lng: originLng };
      body.destination = { lat: destinationLat, lng: destinationLng };
    }

    const originCountry = values.originCountry.trim().toUpperCase();
    const destinationCountry = values.destinationCountry.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(originCountry) || !/^[A-Z]{2}$/.test(destinationCountry)) {
      fail("INVALID_COUNTRY");
      return;
    }
    body.originCountry = originCountry;
    body.destinationCountry = destinationCountry;
    if (values.clientId !== "") body.clientId = values.clientId;
    if (values.cargoCategoryId !== "") body.cargoCategoryId = values.cargoCategoryId;
    if (values.vehicleKindId !== "") body.vehicleKindId = values.vehicleKindId;
    if (values.originCity.trim() !== "") body.originCity = values.originCity.trim();
    if (values.destinationCity.trim() !== "") body.destinationCity = values.destinationCity.trim();
    if (values.currency !== "") body.currency = values.currency;
    if (values.date !== "") body.date = values.date;

    setPending(true);
    try {
      const response = await fetch("/api/calculator/estimate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (response.ok) {
        const data = (await response.json()) as { estimate: EstimateView };
        setResult(data.estimate);
        return;
      }
      setResult(null);
      setError(await failureText(response, errors));
    } catch {
      setResult(null);
      setError(apiErrorText(errors, { code: "NETWORK" }));
    } finally {
      setPending(false);
    }
  }

  const select = (name: keyof EstimateValues, label: string, options: readonly SelectOption[], emptyLabel: string) => {
    const id = `${testId}-${name}`;
    return (
      <label htmlFor={id} className="flex flex-col gap-1 text-sm">
        <span className="font-medium">{label}</span>
        <select id={id} data-testid={id} value={values[name]} onChange={(event) => set(name, event.target.value)} className={INPUT_CLASS}>
          <option value="">{emptyLabel}</option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
    );
  };

  const input = (name: keyof EstimateValues, label: string, extra: { type?: string; inputMode?: "decimal" | "numeric" | "text"; maxLength?: number } = {}) => {
    const id = `${testId}-${name}`;
    return (
      <label htmlFor={id} className="flex flex-col gap-1 text-sm">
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

  const money = (view: EstimateView, minor: string): string =>
    isCurrencyCode(view.breakdown.currency)
      ? formatMoney(BigInt(minor), view.breakdown.currency, locale)
      : `${minor} ${view.breakdown.currency}`;

  const renderResult = (view: EstimateView) => {
    const rows: Array<{ key: string; label: string; value: string }> = [
      { key: "base", label: t("calculator.result.base"), value: money(view, view.breakdown.baseMinor) },
      { key: "distance", label: t("calculator.result.distance"), value: money(view, view.breakdown.distanceMinor) },
      { key: "weight", label: t("calculator.result.weight"), value: money(view, view.breakdown.weightMinor) },
      { key: "subtotal", label: t("calculator.result.subtotal"), value: money(view, view.breakdown.subtotalMinor) },
    ];
    if (view.breakdown.minimumApplied) {
      rows.push({ key: "minimum", label: t("calculator.result.minimum"), value: money(view, view.breakdown.minPriceMinor) });
    }
    return (
      <div data-testid={`${testId}-result`} className="flex flex-col gap-3 rounded-2xl border border-line bg-bg p-4">
        <p className="text-sm text-muted">{t("calculator.result.title")}</p>
        <div>
          <p className="text-sm text-muted">{t("calculator.result.total")}</p>
          <p data-testid={`${testId}-total`} className="text-3xl font-bold">
            {money(view, view.breakdown.totalMinor)}
          </p>
          {view.breakdown.minimumApplied ? (
            <p data-testid={`${testId}-minimum-applied`} className="text-sm font-medium">
              {t("calculator.result.minimumApplied")}
            </p>
          ) : null}
        </div>
        <dl className="grid gap-1 text-sm">
          {rows.map((row) => (
            <div key={row.key} className="flex justify-between gap-4">
              <dt className="text-muted">{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-col gap-1 text-sm text-muted">
          <p data-testid={`${testId}-card`}>{fillTemplate(t("calculator.result.card"), { name: view.card.name })}</p>
          <p>
            {fillTemplate(t("calculator.result.distanceInfo"), {
              km: String(view.distanceMeters / 1000),
              source: t(`calculator.result.source.${view.distanceSource}`),
            })}
          </p>
          <p>{fillTemplate(t("calculator.result.eligible"), { count: view.eligibleCards })}</p>
          <p>{fillTemplate(t("calculator.result.date"), { date: view.priceDate })}</p>
        </div>
      </div>
    );
  };

  const modeOption = (mode: EstimateValues["mode"], label: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="radio"
        name={`${testId}-mode`}
        data-testid={`${testId}-mode-${mode}`}
        checked={values.mode === mode}
        onChange={() => set("mode", mode)}
      />
      <span>{label}</span>
    </label>
  );

  return (
    <section data-testid={testId} data-ready={hydrated ? "true" : "false"} className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-5">
      <div>
        <h2 className="text-lg font-semibold">{t("calculator.estimate.title")}</h2>
        <p className="text-sm text-muted">{t("calculator.estimate.intro")}</p>
      </div>
      <form onSubmit={(event) => void submit(event)} data-testid={`${testId}-form`} className="grid gap-3 sm:grid-cols-2">
        {input("weightKg", t("calculator.estimate.weight"), { inputMode: "numeric" })}
        <div className="flex flex-wrap items-end gap-4 pb-2">
          {modeOption("manual", t("calculator.estimate.distance.manual"))}
          {modeOption("points", t("calculator.estimate.distance.points"))}
        </div>
        {values.mode === "manual" ? (
          input("distanceKm", t("calculator.estimate.distanceKm"), { inputMode: "decimal" })
        ) : (
          <>
            {input("originLat", t("calculator.estimate.originLat"), { inputMode: "decimal" })}
            {input("originLng", t("calculator.estimate.originLng"), { inputMode: "decimal" })}
            {input("destinationLat", t("calculator.estimate.destinationLat"), { inputMode: "decimal" })}
            {input("destinationLng", t("calculator.estimate.destinationLng"), { inputMode: "decimal" })}
          </>
        )}
        {select("clientId", t("calculator.field.client"), clients, t("calculator.field.any"))}
        {select("cargoCategoryId", t("calculator.field.cargoCategory"), categories, t("calculator.field.any"))}
        {select("vehicleKindId", t("calculator.field.vehicleKind"), kinds, t("calculator.field.any"))}
        {select("currency", t("calculator.field.currency"), currencies, t("calculator.field.anyCurrency"))}
        {input("originCountry", t("calculator.field.originCountry"), { maxLength: 2 })}
        {input("originCity", t("calculator.field.originCity"))}
        {input("destinationCountry", t("calculator.field.destinationCountry"), { maxLength: 2 })}
        {input("destinationCity", t("calculator.field.destinationCity"))}
        {input("date", t("calculator.field.date"), { type: "date" })}
        {error === null ? null : (
          <p role="alert" data-testid={`${testId}-error`} className="rounded-lg border border-line bg-bg px-3 py-2 text-sm sm:col-span-2">
            {error}
          </p>
        )}
        <div className="sm:col-span-2">
          <button
            type="submit"
            data-testid={`${testId}-submit`}
            disabled={pending}
            className="h-11 rounded-lg bg-accent px-5 font-semibold text-accent-ink hover:brightness-95 disabled:opacity-60"
          >
            {pending ? t("calculator.estimate.calculating") : t("calculator.estimate.submit")}
          </button>
        </div>
      </form>
      {result === null ? null : renderResult(result)}
    </section>
  );
}