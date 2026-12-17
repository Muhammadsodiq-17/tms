"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";
import { buildInvoiceBody, emptyLine, formatAmount, formatBps, parseTaxPercent, previewTotals, type LineDraft, type OrderChoice } from "@/lib/finance-ui";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { financeErrorText, type FinanceMessageKey, type FinanceMessages } from "@/lib/i18n/finance-messages";
import type { AppLocale } from "@/lib/i18n/locales";
import { CURRENCIES, minorToJson, type CurrencyCode } from "@/lib/money";

const FIELD =
  "h-10 rounded-lg border border-line bg-bg px-3 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent";
const MAX_LINES = 50;

export interface InvoiceFormOrder extends OrderChoice {
  clientId: string;
  currency: CurrencyCode;
}

interface Props {
  messages: FinanceMessages;
  locale: AppLocale;
  clients: ReadonlyArray<{ id: string; name: string }>;
  orders: readonly InvoiceFormOrder[];
  today: string;
}

async function errorCodeOf(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as { error?: { code?: string } };
    return body.error?.code ?? null;
  } catch {
    return null;
  }
}

export function InvoiceForm({ messages: f, locale, clients, orders, today }: Props) {
  const router = useRouter();
  const [clientId, setClientId] = useState("");
  const [currency, setCurrency] = useState<CurrencyCode>("UZS");
  const [issueDate, setIssueDate] = useState(today);
  const [dueDate, setDueDate] = useState("");
  const [taxPercent, setTaxPercent] = useState("0");
  const [notes, setNotes] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [lines, setLines] = useState<readonly LineDraft[]>([emptyLine()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const available = useMemo(() => orders.filter((order) => order.clientId === clientId && order.currency === currency), [orders, clientId, currency]);
  const chosen = available.filter((order) => selected.has(order.id));
  const taxBps = parseTaxPercent(taxPercent);
  const preview = taxBps === null ? null : previewTotals({ orders: chosen, lines, taxRateBps: taxBps, currency });
  const money = (amount: bigint): string => formatAmount(minorToJson(amount), currency, locale);

  const toggle = (id: string): void => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };
  const updateLine = (index: number, patch: Partial<LineDraft>): void => {
    setLines((current) => current.map((line, at) => (at === index ? { ...line, ...patch } : line)));
  };

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const result = buildInvoiceBody({ clientId, currency, issueDate, dueDate, taxPercent, notes, orderIds: chosen.map((order) => order.id), lines });
    if (!result.ok) {
      setError(f[`finance.form.error.${result.error}` as FinanceMessageKey]);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/invoices", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(result.body) });
      if (response.status !== 201) {
        setError(financeErrorText(f, await errorCodeOf(response)));
        return;
      }
      const created = (await response.json()) as { invoice?: { id?: string } };
      router.push(created.invoice?.id === undefined ? "/invoices" : `/invoices/${created.invoice.id}`);
      router.refresh();
    } catch {
      setError(f["finance.error.generic"]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} data-testid="invoice-form" className="flex flex-col gap-5 rounded-2xl border border-line bg-surface p-5">
      <div className="grid gap-3 md:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{f["invoices.new.client"]}</span>
          <select value={clientId} onChange={(event) => setClientId(event.target.value)} data-testid="inv-client" className={FIELD}>
            <option value="">{f["invoices.new.pickClient"]}</option>
            {clients.map((client) => (
              <option key={client.id} value={client.id}>
                {client.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{f["invoices.new.currency"]}</span>
          <select value={currency} onChange={(event) => setCurrency(event.target.value as CurrencyCode)} data-testid="inv-currency" className={FIELD}>
            {CURRENCIES.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{f["invoices.new.issueDate"]}</span>
          <input type="date" value={issueDate} onChange={(event) => setIssueDate(event.target.value)} data-testid="inv-issue" className={FIELD} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{f["invoices.new.dueDate"]}</span>
          <input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} data-testid="inv-due" className={FIELD} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{f["invoices.new.taxPercent"]}</span>
          <input inputMode="decimal" value={taxPercent} onChange={(event) => setTaxPercent(event.target.value)} data-testid="inv-tax" className={FIELD} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{f["invoices.new.notes"]}</span>
          <input value={notes} maxLength={1000} onChange={(event) => setNotes(event.target.value)} data-testid="inv-notes" className={FIELD} />
        </label>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-semibold">{f["invoices.new.orders"]}</legend>
        <p className="text-xs text-muted">{f["invoices.new.ordersHint"]}</p>
        {available.length === 0 ? (
          <p data-testid="inv-no-orders" className="text-sm text-muted">
            {f["invoices.new.noOrders"]}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {available.map((order) => (
              <li key={order.id}>
                <label className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2 text-sm">
                  <span className="flex items-center gap-2">
                    <input type="checkbox" checked={selected.has(order.id)} onChange={() => toggle(order.id)} data-testid={`inv-order-${order.id}`} />
                    <span className="font-medium">{order.number}</span>
                  </span>
                  <span>{formatAmount(order.priceMinor, order.currency, locale)}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      <fieldset className="flex flex-col gap-3">
        <legend className="text-sm font-semibold">{f["invoices.new.lines"]}</legend>
        {lines.map((line, index) => (
          <div key={index} className="grid gap-2 md:grid-cols-[1fr_6rem_9rem_auto]">
            <input
              value={line.description}
              maxLength={200}
              placeholder={f["invoices.new.lineDescription"]}
              aria-label={f["invoices.new.lineDescription"]}
              onChange={(event) => updateLine(index, { description: event.target.value })}
              data-testid={`inv-line-desc-${index}`}
              className={FIELD}
            />
            <input
              inputMode="numeric"
              value={line.quantity}
              placeholder={f["invoices.new.lineQuantity"]}
              aria-label={f["invoices.new.lineQuantity"]}
              onChange={(event) => updateLine(index, { quantity: event.target.value })}
              data-testid={`inv-line-qty-${index}`}
              className={FIELD}
            />
            <input
              inputMode="decimal"
              value={line.unitPrice}
              placeholder={f["invoices.new.lineUnitPrice"]}
              aria-label={f["invoices.new.lineUnitPrice"]}
              onChange={(event) => updateLine(index, { unitPrice: event.target.value })}
              data-testid={`inv-line-price-${index}`}
              className={FIELD}
            />
            <button
              type="button"
              onClick={() => setLines((current) => (current.length === 1 ? [emptyLine()] : current.filter((_, at) => at !== index)))}
              className="h-10 px-2 text-sm text-muted underline underline-offset-2"
            >
              {f["invoices.new.removeLine"]}
            </button>
          </div>
        ))}
        <button
          type="button"
          disabled={lines.length >= MAX_LINES}
          onClick={() => setLines((current) => [...current, emptyLine()])}
          data-testid="inv-add-line"
          className="h-10 w-fit rounded-lg border border-line px-4 text-sm font-medium disabled:opacity-60"
        >
          {f["invoices.new.addLine"]}
        </button>
      </fieldset>

      <section data-testid="inv-preview" className="rounded-xl border border-line p-4 text-sm">
        <h2 className="mb-2 font-semibold">{f["invoices.new.preview"]}</h2>
        {preview === null ? (
          <p className="text-danger-fg">{f["finance.form.error.TAX_INVALID"]}</p>
        ) : (
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
            <dt className="text-muted">{f["invoices.detail.subtotal"]}</dt>
            <dd data-testid="inv-preview-subtotal">{money(preview.subtotalMinor)}</dd>
            <dt className="text-muted">{fillTemplate(f["invoices.detail.tax"], { rate: formatBps(taxBps ?? 0) })}</dt>
            <dd data-testid="inv-preview-tax">{money(preview.taxMinor)}</dd>
            <dt className="font-semibold">{f["invoices.detail.total"]}</dt>
            <dd className="font-semibold" data-testid="inv-preview-total">
              {money(preview.totalMinor)}
            </dd>
          </dl>
        )}
        {preview !== null && preview.invalidLines > 0 ? <p className="mt-2 text-danger-fg">{f["finance.form.error.LINE_INVALID"]}</p> : null}
      </section>

      {error === null ? null : (
        <p role="alert" data-testid="inv-error" className="text-sm font-medium text-danger-fg">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy} data-testid="inv-submit" className="h-11 w-fit rounded-lg bg-accent px-5 font-semibold text-accent-ink disabled:opacity-60">
        {busy ? f["invoices.new.busy"] : f["invoices.new.submit"]}
      </button>
    </form>
  );
}