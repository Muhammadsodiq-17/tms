"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { buildPaymentBody, type PaymentFormInput } from "@/lib/finance-ui";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { financeErrorText, type FinanceMessageKey, type FinanceMessages } from "@/lib/i18n/finance-messages";
import type { CurrencyCode } from "@/lib/money";

const FIELD =
  "h-10 rounded-lg border border-line bg-bg px-3 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent";
const METHODS = ["CASH", "TRANSFER", "CARD", "OTHER"] as const;

interface Props {
  invoiceId: string;
  currency: CurrencyCode;
  /** Balance still to pay, already formatted, for the hint under the title. */
  remaining: string;
  messages: FinanceMessages;
}

async function errorCodeOf(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as { error?: { code?: string } };
    return body.error?.code ?? null;
  } catch {
    return null;
  }
}

/** Records a payment in the invoice currency. The applied amount and the rate are decided by the server. */
export function RecordPaymentForm({ invoiceId, currency, remaining, messages: f }: Props) {
  const router = useRouter();
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<PaymentFormInput["method"]>("TRANSFER");
  const [paidAt, setPaidAt] = useState("");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const result = buildPaymentBody({ amount, currency, method, paidAt, reference, notes });
    if (!result.ok) {
      setError(f[`finance.form.error.${result.error}` as FinanceMessageKey]);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/invoices/${invoiceId}/payments`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(result.body),
      });
      if (response.status !== 201) {
        setError(financeErrorText(f, await errorCodeOf(response)));
        return;
      }
      setAmount("");
      setPaidAt("");
      setReference("");
      setNotes("");
      router.refresh();
    } catch {
      setError(f["finance.error.generic"]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} data-testid="payment-form" className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-5">
      <div>
        <h2 className="text-lg font-semibold">{f["payments.record.title"]}</h2>
        <p className="text-sm text-muted" data-testid="pay-remaining">
          {fillTemplate(f["payments.record.remaining"], { amount: remaining })}
        </p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">
            {f["payments.record.amount"]}, {currency}
          </span>
          <input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} data-testid="pay-amount" className={FIELD} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{f["payments.record.method"]}</span>
          <select value={method} onChange={(event) => setMethod(event.target.value as PaymentFormInput["method"])} data-testid="pay-method" className={FIELD}>
            {METHODS.map((code) => (
              <option key={code} value={code}>
                {f[`payments.method.${code}` as FinanceMessageKey]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{f["payments.record.paidAt"]}</span>
          <input type="date" value={paidAt} onChange={(event) => setPaidAt(event.target.value)} data-testid="pay-date" className={FIELD} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{f["payments.record.reference"]}</span>
          <input value={reference} maxLength={100} onChange={(event) => setReference(event.target.value)} data-testid="pay-ref" className={FIELD} />
        </label>
      </div>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">{f["payments.record.notes"]}</span>
        <input value={notes} maxLength={500} onChange={(event) => setNotes(event.target.value)} data-testid="pay-notes" className={FIELD} />
      </label>
      {error === null ? null : (
        <p role="alert" data-testid="pay-error" className="text-sm font-medium text-danger-fg">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy} data-testid="pay-submit" className="h-11 w-fit rounded-lg bg-accent px-5 font-semibold text-accent-ink disabled:opacity-60">
        {busy ? f["payments.record.busy"] : f["payments.record.submit"]}
      </button>
    </form>
  );
}