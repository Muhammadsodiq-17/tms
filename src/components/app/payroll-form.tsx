"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { formatMoney } from "@/lib/money";

type Locale = Parameters<typeof formatMoney>[2];
type Currency = Parameters<typeof formatMoney>[1];

export type PayrollLabelKey =
  | "add" | "driver" | "from" | "to" | "base" | "perTrip" | "deductions" | "notes" | "defaultHint"
  | "trips" | "net" | "preview" | "save" | "cancel" | "edit" | "recount" | "pay" | "payAsk"
  | "confirm" | "failed" | "noDrivers" | "overlap" | "invalidAmount";
export type PayrollLabels = Record<PayrollLabelKey, string>;
type ErrorText = Readonly<Record<string, string | undefined>>;

export interface DriverOption {
  id: string;
  name: string;
  currency: Currency;
  decimals: number;
  base: string;
  perTrip: string;
}

const INPUT = "w-full rounded-lg border border-line bg-bg px-3 py-2 text-ink";
const PRIMARY = "rounded-lg bg-accent px-4 py-2 font-semibold text-accent-ink disabled:opacity-60";
const LINK = "text-sm font-semibold underline underline-offset-2 disabled:opacity-60";

function toMinor(input: string, decimals: number): string | null {
  const match = /^(\d+)(?:\.(\d*))?$/.exec(input.replace(/\s/g, "").replace(",", "."));
  if (match === null) return null;
  const fraction = match[2] ?? "";
  if (fraction.length > decimals) return null;
  return BigInt((match[1] ?? "") + fraction.padEnd(decimals, "0")).toString();
}

async function send(url: string, method: "POST" | "PATCH", body?: unknown) {
  try {
    const response = await fetch(url, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await response.json()) as { error?: { code?: string }; preview?: Preview };
    return { ok: response.ok, code: data.error?.code ?? "", preview: data.preview };
  } catch {
    return { ok: false, code: "", preview: undefined };
  }
}

interface Preview {
  currency: Currency;
  tripCount: number;
  netPayMinor: string;
  overlaps: boolean;
}

export function PayrollForm(props: {
  drivers: readonly DriverOption[];
  locale: Locale;
  labels: PayrollLabels;
  errorText: ErrorText;
  initialFrom: string;
  initialTo: string;
}) {
  const { drivers, labels } = props;
  const router = useRouter();
  const empty = {
    driverId: drivers[0]?.id ?? "",
    from: props.initialFrom,
    to: props.initialTo,
    base: "",
    perTrip: "",
    deductions: "",
    notes: "",
  };
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState(empty);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const driver = drivers.find((item) => item.id === values.driverId);

  const set = (name: keyof typeof empty, value: string): void => {
    setValues((current) => ({ ...current, [name]: value }));
    setPreview(null);
    setError(null);
  };

  function body(): Record<string, string> | null {
    const result: Record<string, string> = {
      driverId: values.driverId,
      periodStart: values.from,
      periodEnd: values.to,
      notes: values.notes,
    };
    const amounts = [
      ["basePayMinor", values.base],
      ["perTripPayMinor", values.perTrip],
      ["deductionsMinor", values.deductions],
    ] as const;
    for (const [key, raw] of amounts) {
      if (raw.trim() === "") continue;
      const minor = toMinor(raw, driver?.decimals ?? 0);
      if (minor === null) return null;
      result[key] = minor;
    }
    return result;
  }

  async function run(mode: "preview" | "save"): Promise<void> {
    const payload = body();
    if (payload === null) return setError(labels.invalidAmount);
    setBusy(true);
    setError(null);
    const result = await send(mode === "preview" ? "/api/payroll/preview" : "/api/payroll", "POST", payload);
    setBusy(false);
    if (!result.ok) return setError(props.errorText[result.code] ?? labels.failed);
    if (mode === "preview") return setPreview(result.preview ?? null);
    setOpen(false);
    setValues(empty);
    setPreview(null);
    router.refresh();
  }

  function submit(event: FormEvent): void {
    event.preventDefault();
    void run("save");
  }

  if (drivers.length === 0) return <p className="text-sm text-muted">{labels.noDrivers}</p>;
  if (!open) {
    return (
      <button type="button" className={PRIMARY} onClick={() => setOpen(true)} data-testid="add-payroll">
        {labels.add}
      </button>
    );
  }

  const field = (name: keyof typeof empty, label: string, type: "text" | "date", placeholder?: string) => (
    <label className="block text-sm font-semibold">
      {label}
      <input
        className={INPUT}
        type={type}
        name={name}
        inputMode={type === "text" && name !== "notes" ? "decimal" : undefined}
        maxLength={name === "notes" ? 500 : undefined}
        required={type === "date"}
        placeholder={placeholder}
        value={values[name]}
        onChange={(event) => set(name, event.target.value)}
      />
    </label>
  );

  return (
    <form onSubmit={submit} className="w-full space-y-3 rounded-xl border border-line bg-surface p-4" data-testid="payroll-form">
      <label className="block text-sm font-semibold">
        {labels.driver}
        <select className={INPUT} name="driverId" value={values.driverId} onChange={(event) => set("driverId", event.target.value)}>
          {drivers.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name} ({item.currency})
            </option>
          ))}
        </select>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        {field("from", labels.from, "date")}
        {field("to", labels.to, "date")}
        {field("base", labels.base, "text", driver?.base)}
        {field("perTrip", labels.perTrip, "text", driver?.perTrip)}
        {field("deductions", labels.deductions, "text")}
        {field("notes", labels.notes, "text")}
      </div>
      <p className="text-sm text-muted">{labels.defaultHint}</p>
      {preview === null ? null : (
        <div className="rounded-lg border border-line bg-bg p-3" data-testid="payroll-preview">
          <p className="text-sm">
            {labels.trips}: {preview.tripCount}
          </p>
          <p className="text-xl font-bold">
            {labels.net}: {formatMoney(BigInt(preview.netPayMinor), preview.currency, props.locale)}
          </p>
          {preview.overlaps ? <p className="text-sm font-semibold">{labels.overlap}</p> : null}
        </div>
      )}
      {error === null ? null : <p role="alert" className="text-sm font-semibold">{error}</p>}
      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" className={PRIMARY} disabled={busy}>
          {labels.save}
        </button>
        <button type="button" className={LINK} disabled={busy} onClick={() => void run("preview")}>
          {labels.preview}
        </button>
        <button type="button" className={LINK} onClick={() => setOpen(false)}>
          {labels.cancel}
        </button>
      </div>
    </form>
  );
}

export function PayrollEditForm(props: {
  endpoint: string;
  initial: { base: string; perTrip: string; deductions: string; notes: string };
  decimals: number;
  labels: PayrollLabels;
  errorText: ErrorText;
  testId: string;
}) {
  const { labels } = props;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState(props.initial);
  const [recount, setRecount] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    const base = toMinor(values.base || "0", props.decimals);
    const perTrip = toMinor(values.perTrip || "0", props.decimals);
    const deductions = toMinor(values.deductions || "0", props.decimals);
    if (base === null || perTrip === null || deductions === null) return setError(labels.invalidAmount);
    setBusy(true);
    setError(null);
    const result = await send(props.endpoint, "PATCH", {
      basePayMinor: base,
      perTripPayMinor: perTrip,
      deductionsMinor: deductions,
      notes: values.notes,
      recount,
    });
    setBusy(false);
    if (!result.ok) return setError(props.errorText[result.code] ?? labels.failed);
    setOpen(false);
    router.refresh();
  }

  if (!open) {
    return (
      <button type="button" className={LINK} onClick={() => { setValues(props.initial); setOpen(true); }} data-testid={props.testId}>
        {labels.edit}
      </button>
    );
  }

  const field = (name: keyof typeof values, label: string) => (
    <label className="block text-sm font-semibold">
      {label}
      <input
        className={INPUT}
        name={name}
        inputMode={name === "notes" ? undefined : "decimal"}
        maxLength={name === "notes" ? 500 : undefined}
        value={values[name]}
        onChange={(event) => setValues((current) => ({ ...current, [name]: event.target.value }))}
      />
    </label>
  );

  return (
    <form onSubmit={(event) => void submit(event)} className="w-full space-y-3">
      {field("base", labels.base)}
      {field("perTrip", labels.perTrip)}
      {field("deductions", labels.deductions)}
      {field("notes", labels.notes)}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={recount} onChange={(event) => setRecount(event.target.checked)} />
        {labels.recount}
      </label>
      {error === null ? null : <p role="alert" className="text-sm font-semibold">{error}</p>}
      <div className="flex gap-4">
        <button type="submit" className={PRIMARY} disabled={busy}>
          {labels.save}
        </button>
        <button type="button" className={LINK} onClick={() => setOpen(false)}>
          {labels.cancel}
        </button>
      </div>
    </form>
  );
}

export function PayButton(props: { endpoint: string; labels: PayrollLabels; errorText: ErrorText; testId: string }) {
  const { labels } = props;
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function pay(): Promise<void> {
    setBusy(true);
    const result = await send(props.endpoint, "POST");
    setBusy(false);
    if (!result.ok) return setError(props.errorText[result.code] ?? labels.failed);
    router.refresh();
  }

  if (!asking) {
    return (
      <button type="button" className={LINK} onClick={() => setAsking(true)} data-testid={props.testId}>
        {labels.pay}
      </button>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span className="text-sm">{labels.payAsk}</span>
      <button type="button" className={PRIMARY} disabled={busy} onClick={() => void pay()}>
        {labels.confirm}
      </button>
      <button type="button" className={LINK} onClick={() => setAsking(false)}>
        {labels.cancel}
      </button>
      {error === null ? null : <span role="alert" className="text-sm font-semibold">{error}</span>}
    </div>
  );
}