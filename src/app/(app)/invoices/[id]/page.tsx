import Link from "next/link";
import { notFound } from "next/navigation";
import { SendInvoiceButton, VoidInvoiceForm, VoidPaymentForm } from "@/components/app/invoice-actions";
import { RecordPaymentForm } from "@/components/app/payment-form";
import { Badge, CARD_CLASS, ForbiddenNotice } from "@/components/app/ui";
import { appMessages } from "@/lib/i18n/app-messages";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { financeMessages, type FinanceMessageKey } from "@/lib/i18n/finance-messages";
import { canRecordPayment, canSendInvoice, canVoidInvoice, formatAmount, formatBps, invoiceTone } from "@/lib/finance-ui";
import { minorToJson } from "@/lib/money";
import { canDo, requirePageAccess } from "@/server/domain/page-context";
import { getFinanceDeps } from "@/server/finance/deps";
import { ApiError } from "@/server/http";
import { getInvoice, isOverdue } from "@/server/invoices/service";
import { parsePaymentListParams } from "@/server/payments/schema";
import { listPayments } from "@/server/payments/service";

const day = (date: Date): string => date.toISOString().slice(0, 10);

export default async function InvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const access = await requirePageAccess("FINANCE", "VIEW");
  const m = appMessages[access.locale];
  const f = financeMessages[access.locale];
  if (!access.allowed || access.ctx.role === "DRIVER") return <ForbiddenNotice messages={m} />;

  const { ctx, locale } = access;
  const deps = getFinanceDeps();
  const now = deps.now();
  const { id } = await params;

  let invoice;
  try {
    invoice = await getInvoice(deps, ctx.companyId, id);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  }

  const [payments, canEdit, canDelete] = await Promise.all([
    listPayments(deps, ctx.companyId, parsePaymentListParams(new URLSearchParams({ invoiceId: invoice.id, includeVoided: "true" }))),
    canDo(ctx, "FINANCE", "EDIT"),
    canDo(ctx, "FINANCE", "DELETE"),
  ]);

  const money = (amount: bigint): string => formatAmount(minorToJson(amount), invoice.currency, locale);
  const overdue = isOverdue(invoice, now);
  const balance = invoice.status === "VOID" ? 0n : invoice.totalMinor > invoice.paidMinor ? invoice.totalMinor - invoice.paidMinor : 0n;
  const statusLabel = f[`invoices.status.${invoice.status}` as FinanceMessageKey];

  return (
    <>
      <div>
        <Link href="/invoices" className="text-sm text-muted underline underline-offset-2">
          {f["invoices.detail.back"]}
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight" data-testid="invoice-number">
            {invoice.number}
          </h1>
          <Badge tone={invoiceTone(invoice.status, false)} testId="invoice-detail-status">
            {statusLabel}
          </Badge>
          {overdue ? (
            <Badge tone="danger" testId="invoice-detail-overdue">
              {f["invoices.overdue"]}
            </Badge>
          ) : null}
        </div>
      </div>

      <section className={CARD_CLASS}>
        <dl className="grid gap-3 text-sm md:grid-cols-3">
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-muted">{f["invoices.detail.client"]}</dt>
            <dd className="font-semibold" data-testid="invoice-client">
              {invoice.clientName}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-muted">{f["invoices.detail.issueDate"]}</dt>
            <dd className="font-semibold">{day(invoice.issueDate)}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-muted">{f["invoices.detail.dueDate"]}</dt>
            <dd className="font-semibold">{invoice.dueDate === null ? f["invoices.detail.noDueDate"] : day(invoice.dueDate)}</dd>
          </div>
        </dl>
        <div className="flex flex-wrap items-start gap-4">
          <a href={`/api/invoices/${invoice.id}/pdf?lang=${locale}`} data-testid="invoice-pdf" className="h-11 rounded-lg border border-line px-5 py-2.5 text-sm font-semibold">
            {f["invoices.detail.pdf"]}
          </a>
          {canEdit && canSendInvoice(invoice.status) ? <SendInvoiceButton invoiceId={invoice.id} messages={f} /> : null}
          {canDelete && canVoidInvoice(invoice.status) ? <VoidInvoiceForm invoiceId={invoice.id} messages={f} /> : null}
        </div>
      </section>

      <section className={CARD_CLASS}>
        <h2 className="text-lg font-semibold">{f["invoices.detail.items"]}</h2>
        <ul className="flex flex-col divide-y divide-line">
          {invoice.items.map((item) => (
            <li key={item.id} data-testid="invoice-item" className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-sm">
              <span className="min-w-0 flex-1 font-medium">{item.description}</span>
              <span className="text-muted">
                {item.quantity} × {money(item.unitPriceMinor)}
              </span>
              <span className="font-semibold">{money(item.totalMinor)}</span>
            </li>
          ))}
        </ul>
        <dl className="ml-auto grid w-full max-w-sm grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted">{f["invoices.detail.subtotal"]}</dt>
          <dd>{money(invoice.subtotalMinor)}</dd>
          <dt className="text-muted">{fillTemplate(f["invoices.detail.tax"], { rate: formatBps(invoice.taxRateBps) })}</dt>
          <dd>{money(invoice.taxMinor)}</dd>
          <dt className="font-semibold">{f["invoices.detail.total"]}</dt>
          <dd className="font-semibold" data-testid="invoice-detail-total">
            {money(invoice.totalMinor)}
          </dd>
          <dt className="text-muted">{f["invoices.detail.paid"]}</dt>
          <dd data-testid="invoice-detail-paid">{money(invoice.paidMinor)}</dd>
          <dt className="font-semibold">{f["invoices.detail.balance"]}</dt>
          <dd className="font-semibold" data-testid="invoice-detail-balance">
            {money(balance)}
          </dd>
        </dl>
        {invoice.notes === null || invoice.notes === "" ? null : (
          <p className="text-sm">
            <span className="font-medium">{f["invoices.detail.notes"]}: </span>
            {invoice.notes}
          </p>
        )}
      </section>

      {canEdit && canRecordPayment(invoice.status) ? (
        <RecordPaymentForm invoiceId={invoice.id} currency={invoice.currency} remaining={money(balance)} messages={f} />
      ) : null}

      <section className={CARD_CLASS}>
        <h2 className="text-lg font-semibold">{f["invoices.detail.payments"]}</h2>
        {payments.items.length === 0 ? (
          <p className="text-sm text-muted" data-testid="invoice-no-payments">
            {f["invoices.detail.noPayments"]}
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {payments.items.map((payment) => (
              <li key={payment.id} data-testid="payment-row" className="flex flex-col gap-2 py-3 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className={payment.voidedAt === null ? "font-semibold" : "font-semibold text-muted line-through"}>{money(payment.appliedMinor)}</span>
                  <span className="text-muted">
                    {f[`payments.method.${payment.method}` as FinanceMessageKey]} · {day(payment.paidAt)}
                    {payment.reference === null ? "" : ` · ${payment.reference}`}
                  </span>
                  {payment.voidedAt === null ? null : (
                    <Badge tone="danger" testId="payment-voided">
                      {f["payments.list.voided"]}
                    </Badge>
                  )}
                </div>
                {canDelete && payment.voidedAt === null ? <VoidPaymentForm paymentId={payment.id} messages={f} /> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}