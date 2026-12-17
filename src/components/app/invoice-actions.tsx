"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { financeErrorText, type FinanceMessages } from "@/lib/i18n/finance-messages";

const FIELD =
  "h-10 rounded-lg border border-line bg-bg px-3 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent";

async function errorCodeOf(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as { error?: { code?: string } };
    return body.error?.code ?? null;
  } catch {
    return null;
  }
}

/** Sends a DRAFT. The server decides whether it may be sent; its error code is shown as text. */
export function SendInvoiceButton({ invoiceId, messages: f }: { invoiceId: string; messages: FinanceMessages }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/invoices/${invoiceId}/send`, { method: "POST" });
      if (!response.ok) {
        setError(financeErrorText(f, await errorCodeOf(response)));
        return;
      }
      router.refresh();
    } catch {
      setError(f["finance.error.generic"]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <button type="button" disabled={busy} onClick={() => void send()} data-testid="inv-send" className="h-11 rounded-lg bg-accent px-5 font-semibold text-accent-ink disabled:opacity-60">
        {busy ? f["invoices.detail.sending"] : f["invoices.detail.send"]}
      </button>
      {error === null ? null : (
        <p role="alert" data-testid="inv-action-error" className="text-sm font-medium text-danger-fg">
          {error}
        </p>
      )}
    </div>
  );
}

interface ReasonActionProps {
  /** POST target, for example /api/invoices/:id/void. */
  url: string;
  openLabel: string;
  reasonLabel: string;
  confirmLabel: string;
  messages: FinanceMessages;
  testId: string;
}

/** Opens a small form asking for a reason, then POSTs { reason }. Used for voiding invoices and payments. */
function ReasonAction({ url, openLabel, reasonLabel, confirmLabel, messages: f, testId }: ReasonActionProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const clean = reason.trim();
    if (clean === "") {
      setError(f["finance.form.error.REASON_REQUIRED"]);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reason: clean }) });
      if (!response.ok) {
        setError(financeErrorText(f, await errorCodeOf(response)));
        return;
      }
      setOpen(false);
      setReason("");
      router.refresh();
    } catch {
      setError(f["finance.error.generic"]);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} data-testid={`${testId}-open`} className="text-sm text-muted underline underline-offset-2 hover:text-ink">
        {openLabel}
      </button>
    );
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-2 rounded-xl border border-line p-3">
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">{reasonLabel}</span>
        <input value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} data-testid={`${testId}-reason`} className={FIELD} />
      </label>
      {error === null ? null : (
        <p role="alert" data-testid={`${testId}-error`} className="text-sm font-medium text-danger-fg">
          {error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={busy} data-testid={`${testId}-confirm`} className="h-10 rounded-lg bg-danger-fg px-4 text-sm font-semibold text-danger-bg disabled:opacity-60">
          {busy ? f["invoices.detail.voiding"] : confirmLabel}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="text-sm text-muted underline underline-offset-2">
          ×
        </button>
      </div>
    </form>
  );
}

export function VoidInvoiceForm({ invoiceId, messages }: { invoiceId: string; messages: FinanceMessages }) {
  return (
    <ReasonAction
      url={`/api/invoices/${invoiceId}/void`}
      openLabel={messages["invoices.detail.void"]}
      reasonLabel={messages["invoices.detail.voidReason"]}
      confirmLabel={messages["invoices.detail.voidConfirm"]}
      messages={messages}
      testId="inv-void"
    />
  );
}

export function VoidPaymentForm({ paymentId, messages }: { paymentId: string; messages: FinanceMessages }) {
  return (
    <ReasonAction
      url={`/api/payments/${paymentId}/void`}
      openLabel={messages["payments.void"]}
      reasonLabel={messages["payments.voidReason"]}
      confirmLabel={messages["payments.voidConfirm"]}
      messages={messages}
      testId="payment-void"
    />
  );
}