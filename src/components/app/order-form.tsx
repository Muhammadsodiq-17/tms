"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { apiErrorText, parseApiFailure, type ErrorMessages } from "@/lib/app-ui";
import { MoneyError, minorToJson, parseMinor, type CurrencyCode } from "@/lib/money";
import {
  MAX_DATE,
  MIN_DATE,
  checkOrderForm,
  issuesFromApi,
  type FieldIssue,
  type OrderValidationText,
} from "@/lib/order-validation";
import { useHydrated } from "@/lib/use-hydrated";

export interface OrderFormLabels {
  type: string;
  typeLocal: string;
  typeInternational: string;
  client: string;
  category: string;
  description: string;
  weight: string;
  volume: string;
  price: string;
  currency: string;
  originCountry: string;
  originCity: string;
  originAddress: string;
  destinationCountry: string;
  destinationCity: string;
  destinationAddress: string;
  pickup: string;
  delivery: string;
  border: string;
  customs: string;
  cmr: string;
  notes: string;
  save: string;
  saving: string;
}

interface OrderFormProps {
  clients: ReadonlyArray<{ id: string; label: string }>;
  categories: ReadonlyArray<{ id: string; label: string }>;
  currencies: readonly CurrencyCode[];
  countries: ReadonlyArray<{ id: string; label: string }>;
  validation: OrderValidationText;
  labels: OrderFormLabels;
  errors: ErrorMessages;
}

const INPUT = "w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent";

function toIso(value: string): string | null {
  const date = new Date(value);
  return value === "" || Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function OrderForm({ clients, categories, currencies, countries, validation, labels, errors }: OrderFormProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [type, setType] = useState<"LOCAL" | "INTERNATIONAL">("LOCAL");
  const [currency, setCurrency] = useState<CurrencyCode>(currencies[0] ?? "UZS");
  const [v, setV] = useState<Record<string, string>>({ clientId: clients[0]?.id ?? "", cargoCategoryId: categories[0]?.id ?? "", originCountry: "UZ", destinationCountry: "" });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const set = (name: string, value: string): void => setV((current) => ({ ...current, [name]: value }));
  const international = type === "INTERNATIONAL";
  const [issues, setIssues] = useState<FieldIssue[]>([]);
  const invalid = (name: string): boolean => issues.some((issue) => issue.field === name);
  const border = (name: string): string => (invalid(name) ? `${INPUT} !border-danger-line ring-2 ring-danger-line` : INPUT);
  const fieldLabel: Record<string, string> = { ...labels, clientId: labels.client, cargoCategoryId: labels.category };

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    const required = ["clientId", "cargoCategoryId", "description", "weight", "price", "originCity", "destinationCity", "pickup", "delivery"];
    if (international) required.push("originCountry", "destinationCountry", "border", "cmr");
    const found = checkOrderForm(v, required);
    setIssues(found);
    if (found.length > 0) return;
    let priceMinor: string;
    try {
      priceMinor = minorToJson(parseMinor(v.price ?? "", currency));
    } catch (failure) {
      if (!(failure instanceof MoneyError)) throw failure;
      setIssues([{ field: "price", code: "INVALID" }]);
      setError(apiErrorText(errors, { code: "INVALID_PRICE" }));
      return;
    }
    const pickup = toIso(v.pickup ?? "");
    const delivery = toIso(v.delivery ?? "");
    if (pickup === null || delivery === null) {
      setError(apiErrorText(errors, { code: "INVALID_DATE" }));
      return;
    }
    const volume = (v.volume ?? "").trim();
    const body: Record<string, unknown> = {
      type,
      clientId: v.clientId,
      cargoCategoryId: v.cargoCategoryId,
      cargoDescription: (v.description ?? "").trim(),
      weightKg: Number(v.weight),
      volumeM3: volume === "" ? null : Number(volume),
      priceMinor,
      currency,
      originCity: (v.originCity ?? "").trim(),
      originAddress: v.originAddress ?? "",
      destinationCity: (v.destinationCity ?? "").trim(),
      destinationAddress: v.destinationAddress ?? "",
      plannedPickupAt: pickup,
      plannedDeliveryAt: delivery,
      notes: v.notes ?? "",
    };
    if (international) {
      Object.assign(body, {
        originCountry: v.originCountry,
        destinationCountry: v.destinationCountry,
        borderCrossing: v.border ?? "",
        customsNotes: v.customs ?? "",
        cmrNumber: v.cmr ?? "",
      });
    }
    setPending(true);
    try {
      const response = await fetch("/api/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      let data: unknown = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }
      if (response.ok && typeof data === "object" && data !== null && "order" in data) {
        const order = (data as { order: { id: string } }).order;
        router.push(`/orders/${order.id}`);
        return;
      }
      const fieldIssues = issuesFromApi(data);
      setIssues(fieldIssues);
      if (fieldIssues.length === 0) setError(apiErrorText(errors, parseApiFailure(data)));
    } catch {
      setError(apiErrorText(errors, { code: "NETWORK" }));
    } finally {
      setPending(false);
    }
  }

  const text = (name: string, label: string, extra: { required?: boolean; type?: string; step?: string; wide?: boolean } = {}) => (
    <label key={name} className={`flex flex-col gap-1 text-sm ${extra.wide === true ? "sm:col-span-2" : ""}`}>
      <span className="font-medium">{label}</span>
      <input
        data-testid={`order-${name}`}
        type={extra.type ?? "text"}
        step={extra.step}
        required={extra.required}
        min={extra.type === "datetime-local" ? MIN_DATE : undefined}
        max={extra.type === "datetime-local" ? MAX_DATE : undefined}
        aria-invalid={invalid(name)}
        value={v[name] ?? ""}
        onChange={(event) => set(name, event.target.value)}
        className={border(name)}
      />
    </label>
  );
  const select = (name: string, label: string, options: ReadonlyArray<{ id: string; label: string }>) => (
    <label key={name} className="flex flex-col gap-1 text-sm">
      <span className="font-medium">{label}</span>
      <select data-testid={`order-${name}`} required aria-invalid={invalid(name)} value={v[name] ?? ""} onChange={(event) => set(name, event.target.value)} className={border(name)}>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <form noValidate onSubmit={(event) => void submit(event)} data-testid="order-form" data-ready={hydrated ? "true" : "false"} className="grid gap-4 rounded-2xl border border-line bg-surface p-5 sm:grid-cols-2">
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">{labels.type}</span>
        <select data-testid="order-type" value={type} onChange={(event) => setType(event.target.value === "INTERNATIONAL" ? "INTERNATIONAL" : "LOCAL")} className={INPUT}>
          <option value="LOCAL">{labels.typeLocal}</option>
          <option value="INTERNATIONAL">{labels.typeInternational}</option>
        </select>
      </label>
      {select("clientId", labels.client, clients)}
      {select("cargoCategoryId", labels.category, categories)}
      {text("description", labels.description, { required: true, wide: true })}
      {text("weight", labels.weight, { required: true, type: "number", step: "1" })}
      {text("volume", labels.volume, { type: "number", step: "0.01" })}
      {text("price", labels.price, { required: true })}
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">{labels.currency}</span>
        <select data-testid="order-currency" value={currency} onChange={(event) => setCurrency(event.target.value as CurrencyCode)} className={INPUT}>
          {currencies.map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </select>
      </label>
      {international ? select("originCountry", labels.originCountry, [{ id: "", label: validation.choose }, ...countries]) : null}
      {text("originCity", labels.originCity, { required: true })}
      {text("originAddress", labels.originAddress)}
      {international ? select("destinationCountry", labels.destinationCountry, [{ id: "", label: validation.choose }, ...countries]) : null}
      {text("destinationCity", labels.destinationCity, { required: true })}
      {text("destinationAddress", labels.destinationAddress)}
      {text("pickup", labels.pickup, { required: true, type: "datetime-local" })}
      {text("delivery", labels.delivery, { required: true, type: "datetime-local" })}
      {international ? text("border", labels.border, { required: true }) : null}
      {international ? text("cmr", labels.cmr, { required: true }) : null}
      {international ? text("customs", labels.customs, { wide: true }) : null}
      {text("notes", labels.notes, { wide: true })}
      {issues.length === 0 ? null : (
        <ul role="alert" data-testid="order-issues" className="rounded-lg border border-danger-line bg-danger-bg px-3 py-2 text-sm text-danger-fg sm:col-span-2">
          {issues.map((issue) => (
            <li key={`${issue.field}-${issue.code}`}>{`${fieldLabel[issue.field] ?? issue.field}: ${validation[issue.code]}`}</li>
          ))}
        </ul>
      )}
      {error === null ? null : (
        <p role="alert" data-testid="order-error" className="rounded-lg border border-line bg-bg px-3 py-2 text-sm sm:col-span-2">
          {error}
        </p>
      )}
      <button type="submit" data-testid="order-submit" disabled={pending} className="h-11 rounded-lg bg-accent px-5 font-semibold text-accent-ink hover:brightness-95 disabled:opacity-60 sm:col-span-2">
        {pending ? labels.saving : labels.save}
      </button>
    </form>
  );
}
