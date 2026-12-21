"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { CURRENCIES, formatMoney, type CurrencyCode } from "@/lib/money";
import { buildPaySettingsBody } from "@/lib/pay-settings";

type Locale = Parameters<typeof formatMoney>[2];
type ErrorText = Readonly<Record<string, string | undefined>>;

export interface PaySettingsDriver {
  id: string;
  name: string;
  currency: CurrencyCode;
  /** Decimal strings of minor units, for showing the amounts. */
  baseMinor: string;
  perTripMinor: string;
  /** Plain input text, for the edit form. */
  base: string;
  perTrip: string;
}

export interface PaySettingsLabels {
  title: string;
  hint: string;
  currency: string;
  base: string;
  perTrip: string;
  edit: string;
  save: string;
  cancel: string;
  failed: string;
  invalidAmount: string;
}

const INPUT = "w-full rounded-lg border border-line bg-bg px-3 py-2 text-ink";
const PRIMARY = "rounded-lg bg-accent px-4 py-2 font-semibold text-accent-ink disabled:opacity-60";
const LINK = "text-sm font-semibold underline underline-offset-2 disabled:opacity-60";

async function patch(url: string, body: unknown): Promise<{ ok: boolean; code: string }> {
  try {
    const response = await fetch(url, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = (await response.json().catch(() => ({}))) as { error?: { code?: string } };
    return { ok: response.ok, code: data.error?.code ?? "" };
  } catch {
    return { ok: false, code: "" };
  }
}

function Row(props: { driver: PaySettingsDriver; editable: boolean; locale: Locale; labels: PaySettingsLabels; errorText: ErrorText }) {
  const { driver, labels } = props;
  const router = useRouter();
  const initial = { currency: driver.currency as string, base: driver.base, perTrip: driver.perTrip };
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (name: keyof typeof initial, value: string): void => {
    setValues((current) => ({ ...current, [name]: value }));
    setError(null);
  };

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    const body = buildPaySettingsBody(values);
    if (body === null) return setError(labels.invalidAmount);
    setBusy(true);
    const result = await patch(`/api/payroll/drivers/${driver.id}`, body);
    setBusy(false);
    if (!result.ok) return setError(props.errorText[result.code] ?? labels.failed);
    setEditing(false);
    router.refresh();
  }

  const money = (minor: string): string => formatMoney(BigInt(minor), driver.currency, props.locale);

  if (!editing) {
    return (
      <li className="flex flex-wrap items-center justify-between gap-3" data-testid="pay-settings-row">
        <div>
          <p className="font-semibold">{driver.name}</p>
          <p className="text-sm text-muted">
            {labels.base}: {money(driver.baseMinor)} &middot; {labels.perTrip}: {money(driver.perTripMinor)}
          </p>
        </div>
        {props.editable ? (
          <button type="button" className={LINK} onClick={() => setEditing(true)} data-testid={`pay-settings-edit-${driver.id}`}>
            {labels.edit}
          </button>
        ) : null}
      </li>
    );
  }

  return (
    <li>
      <form onSubmit={(event) => void submit(event)} className="space-y-3 rounded-lg border border-line bg-bg p-3" data-testid="pay-settings-form">
        <p className="font-semibold">{driver.name}</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block text-sm font-semibold">
            {labels.currency}
            <select className={INPUT} name="currency" value={values.currency} onChange={(event) => set("currency", event.target.value)}>
              {CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-semibold">
            {labels.base}
            <input className={INPUT} name="base" inputMode="decimal" required value={values.base} onChange={(event) => set("base", event.target.value)} />
          </label>
          <label className="block text-sm font-semibold">
            {labels.perTrip}
            <input className={INPUT} name="perTrip" inputMode="decimal" required value={values.perTrip} onChange={(event) => set("perTrip", event.target.value)} />
          </label>
        </div>
        {error === null ? null : (
          <p role="alert" className="text-sm font-semibold">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-4">
          <button type="submit" className={PRIMARY} disabled={busy}>
            {labels.save}
          </button>
          <button
            type="button"
            className={LINK}
            disabled={busy}
            onClick={() => {
              setValues(initial);
              setError(null);
              setEditing(false);
            }}
          >
            {labels.cancel}
          </button>
        </div>
      </form>
    </li>
  );
}

/** The pay defaults every new payroll entry of a driver starts from. */
export function DriverPaySettings(props: {
  drivers: readonly PaySettingsDriver[];
  editable: boolean;
  locale: Locale;
  labels: PaySettingsLabels;
  errorText: ErrorText;
}) {
  if (props.drivers.length === 0) return null;
  return (
    <section className="w-full space-y-3 rounded-xl border border-line bg-surface p-4" data-testid="driver-pay-settings">
      <h2 className="text-lg font-bold">{props.labels.title}</h2>
      <p className="text-sm text-muted">{props.labels.hint}</p>
      <ul className="space-y-3">
        {props.drivers.map((driver) => (
          <Row key={driver.id} driver={driver} editable={props.editable} locale={props.locale} labels={props.labels} errorText={props.errorText} />
        ))}
      </ul>
    </section>
  );
}