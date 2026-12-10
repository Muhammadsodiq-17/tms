import { minorToJson } from "@/lib/money";
import type { InvoiceRecord, InvoiceSummary } from "@/server/invoices/ports";
import { isOverdue } from "@/server/invoices/service";
import type { PaymentRecord, PaymentTotalsRow, CurrencyTotals } from "@/server/payments/ports";

const day = (date: Date | null): string | null => (date === null ? null : date.toISOString().slice(0, 10));
const instant = (date: Date | null): string | null => (date === null ? null : date.toISOString());

/** Still to be paid. A draft owes its total, a void invoice owes nothing. */
function balanceOf(invoice: InvoiceSummary): bigint {
  if (invoice.status === "VOID") return 0n;
  const balance = invoice.totalMinor - invoice.paidMinor;
  return balance > 0n ? balance : 0n;
}

/** Amounts are decimal strings of minor units, never numbers. No companyId and no exchange rate leave the server. */
export function invoiceSummaryJson(invoice: InvoiceSummary, now: Date) {
  return {
    id: invoice.id,
    number: invoice.number,
    clientId: invoice.clientId,
    clientName: invoice.clientName,
    status: invoice.status,
    overdue: isOverdue(invoice, now),
    currency: invoice.currency,
    issueDate: day(invoice.issueDate),
    dueDate: day(invoice.dueDate),
    subtotalMinor: minorToJson(invoice.subtotalMinor),
    taxRateBps: invoice.taxRateBps,
    taxMinor: minorToJson(invoice.taxMinor),
    totalMinor: minorToJson(invoice.totalMinor),
    paidMinor: minorToJson(invoice.paidMinor),
    balanceMinor: minorToJson(balanceOf(invoice)),
    notes: invoice.notes,
    sentAt: instant(invoice.sentAt),
    voidedAt: instant(invoice.voidedAt),
    createdAt: instant(invoice.createdAt),
  };
}

export function invoiceJson(invoice: InvoiceRecord, now: Date) {
  return {
    ...invoiceSummaryJson(invoice, now),
    items: invoice.items.map((item) => ({
      id: item.id,
      orderId: item.orderId,
      description: item.description,
      quantity: item.quantity,
      unitPriceMinor: minorToJson(item.unitPriceMinor),
      totalMinor: minorToJson(item.totalMinor),
      sortOrder: item.sortOrder,
    })),
  };
}

export function paymentJson(payment: PaymentRecord) {
  return {
    id: payment.id,
    invoiceId: payment.invoiceId,
    invoiceNumber: payment.invoiceNumber,
    clientId: payment.clientId,
    clientName: payment.clientName,
    amountMinor: minorToJson(payment.amountMinor),
    currency: payment.currency,
    appliedMinor: minorToJson(payment.appliedMinor),
    method: payment.method,
    paidAt: instant(payment.paidAt),
    reference: payment.reference,
    notes: payment.notes,
    voidedAt: instant(payment.voidedAt),
    createdAt: instant(payment.createdAt),
  };
}

export const totalsRowJson = (row: PaymentTotalsRow) => ({
  clientId: row.clientId,
  clientName: row.clientName,
  currency: row.currency,
  receivedMinor: minorToJson(row.receivedMinor),
  pendingMinor: minorToJson(row.pendingMinor),
});

export const currencyTotalsJson = (block: CurrencyTotals) => ({
  currency: block.currency,
  receivedMinor: minorToJson(block.receivedMinor),
  pendingMinor: minorToJson(block.pendingMinor),
});
