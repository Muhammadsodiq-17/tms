import { minorToJson } from "@/lib/money";
import { parseId } from "@/server/domain/http";
import { ApiError, assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import { invoiceJson, requireFinanceActor } from "@/server/invoices/handlers";
import type { InvoiceRecord, InvoicesActor } from "@/server/invoices/ports";
import { getInvoice, syncInvoicedOrders, syncVoidedOrders } from "@/server/invoices/service";
import type { PaymentRecord, PaymentsDeps } from "./ports";
import {
  parsePaymentListParams,
  parsePaymentTotalsParams,
  recordPaymentSchema,
  toRecordPaymentInput,
  voidPaymentSchema,
} from "./schema";
import {
  getPayment,
  listPayments,
  paymentTotals,
  recordPayment,
  syncPaidOrders,
  syncUnpaidOrders,
  voidPayment,
} from "./service";

const iso = (date: Date | null): string | null => (date === null ? null : date.toISOString());
const day = (date: Date): string => date.toISOString().slice(0, 10);

export function paymentJson(payment: PaymentRecord) {
  return {
    id: payment.id,
    invoiceId: payment.invoiceId,
    invoiceNumber: payment.invoiceNumber,
    clientId: payment.clientId,
    clientName: payment.clientName,
    amountMinor: minorToJson(payment.amountMinor),
    currency: payment.currency,
    exchangeRateScaled: minorToJson(payment.exchangeRateScaled),
    appliedMinor: minorToJson(payment.appliedMinor),
    method: payment.method,
    paidAt: iso(payment.paidAt),
    reference: payment.reference,
    notes: payment.notes,
    recordedById: payment.recordedById,
    voided: payment.voidedAt !== null,
    voidedAt: iso(payment.voidedAt),
    createdAt: iso(payment.createdAt),
  };
}

/**
 * Brings the orders of an invoice in line with its status, using the same checked steps as the normal
 * flow. Every step skips orders that are already where they should be, so calling it again is safe.
 * Used to finish a send, payment or void whose order sync stopped half way.
 */
export async function repairInvoiceOrders(deps: PaymentsDeps, actor: InvoicesActor, invoiceId: string): Promise<InvoiceRecord> {
  const invoice = await getInvoice(deps, actor.companyId, invoiceId);
  switch (invoice.status) {
    case "DRAFT":
      throw new ApiError(409, "INVOICE_NOT_ISSUED", { status: invoice.status });
    case "VOID":
      await syncVoidedOrders(deps, actor, invoiceId, "Repair");
      break;
    case "PAID":
      await syncPaidOrders(deps, actor, invoiceId);
      break;
    case "SENT":
    case "PARTIAL":
      await syncInvoicedOrders(deps, actor, invoiceId);
      await syncUnpaidOrders(deps, actor, invoiceId, "Repair");
      break;
  }
  return getInvoice(deps, actor.companyId, invoiceId);
}

export function handleListPayments(request: Request, deps: PaymentsDeps): Promise<Response> {
  return handle(async () => {
    const actor = await requireFinanceActor(request, deps, "VIEW");
    const page = await listPayments(deps, actor.companyId, parsePaymentListParams(new URL(request.url).searchParams));
    return jsonResponse({ items: page.items.map(paymentJson), total: page.total });
  });
}

export function handleGetPayment(request: Request, deps: PaymentsDeps, id: string): Promise<Response> {
  return handle(async () => {
    const actor = await requireFinanceActor(request, deps, "VIEW");
    return jsonResponse({ payment: paymentJson(await getPayment(deps, actor.companyId, parseId(id))) });
  });
}

export function handleRecordPayment(request: Request, deps: PaymentsDeps, invoiceId: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireFinanceActor(request, deps, "EDIT");
    const recordId = parseId(invoiceId);
    const body = await readJson(request, recordPaymentSchema);
    const now = deps.now();
    const result = await recordPayment(deps, actor, recordId, toRecordPaymentInput(body, now));
    return jsonResponse({ payment: paymentJson(result.payment), invoice: invoiceJson(result.invoice, now) }, 201);
  });
}

/** Voiding a payment is a destructive step, so it needs FINANCE DELETE, not just EDIT. */
export function handleVoidPayment(request: Request, deps: PaymentsDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireFinanceActor(request, deps, "DELETE");
    const recordId = parseId(id);
    const body = await readJson(request, voidPaymentSchema);
    const result = await voidPayment(deps, actor, recordId, body.reason);
    return jsonResponse({ payment: paymentJson(result.payment), invoice: invoiceJson(result.invoice, deps.now()) });
  });
}

/** Received and pending per client and per currency; every currency has its own block and none are added together. */
export function handlePaymentTotals(request: Request, deps: PaymentsDeps): Promise<Response> {
  return handle(async () => {
    const actor = await requireFinanceActor(request, deps, "VIEW");
    const query = parsePaymentTotalsParams(new URL(request.url).searchParams, deps.now());
    const totals = await paymentTotals(deps, actor.companyId, query);
    return jsonResponse({
      period: { from: day(query.from), to: day(query.to) },
      rows: totals.rows.map((row) => ({
        clientId: row.clientId,
        clientName: row.clientName,
        currency: row.currency,
        receivedMinor: minorToJson(row.receivedMinor),
        pendingMinor: minorToJson(row.pendingMinor),
      })),
      byCurrency: totals.byCurrency.map((block) => ({
        currency: block.currency,
        receivedMinor: minorToJson(block.receivedMinor),
        pendingMinor: minorToJson(block.pendingMinor),
      })),
    });
  });
}

export function handleRepairInvoice(request: Request, deps: PaymentsDeps, invoiceId: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireFinanceActor(request, deps, "EDIT");
    const invoice = await repairInvoiceOrders(deps, actor, parseId(invoiceId));
    return jsonResponse({ invoice: invoiceJson(invoice, deps.now()) });
  });
}