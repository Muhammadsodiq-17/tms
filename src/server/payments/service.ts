import type { Currency, PaymentMethod } from "@prisma/client";
import { minorToJson } from "@/lib/money";
import { notFound } from "@/server/domain/http";
import type { Page } from "@/server/domain/ports";
import { ApiError } from "@/server/http";
import type { InvoiceRecord, InvoicesActor } from "@/server/invoices/ports";
import { rollbackOrderStatus } from "@/server/invoices/order-rollback";
import { getInvoice, syncInvoicedOrders } from "@/server/invoices/service";
import type { OrdersActor } from "@/server/orders/ports";
import { changeStatus } from "@/server/orders/service";
import type { AuditEntry, AuditJson } from "@/server/ports";
import { RATE_SCALE } from "@/lib/money";
import type {
  CurrencyTotals,
  PaymentListQuery,
  PaymentRecord,
  PaymentTotalsQuery,
  PaymentTotalsRow,
  PaymentsDeps,
} from "./ports";

const MAX_MINOR = 10n ** 15n;
const MAX_REFERENCE = 100;
const MAX_NOTES = 500;
const MAX_REASON = 300;

export interface RecordPaymentInput {
  amountMinor: bigint;
  currency: Currency;
  method: PaymentMethod;
  paidAt: Date;
  reference: string | null;
  notes: string | null;
}

export interface PaymentTotals {
  rows: PaymentTotalsRow[];
  /** One block per currency; currencies are never added together. */
  byCurrency: CurrencyTotals[];
}

const invalid = (path: string, message: string): ApiError =>
  new ApiError(400, "VALIDATION_FAILED", { issues: [{ path, message }] });

const orderIdsOf = (invoice: InvoiceRecord): string[] =>
  invoice.items.flatMap((item) => (item.orderId === null ? [] : [item.orderId]));

const ordersActor = (actor: InvoicesActor): OrdersActor => ({
  companyId: actor.companyId,
  userId: actor.userId,
  role: actor.role,
  driverId: null,
});

function auditEntry(
  actor: InvoicesActor,
  action: string,
  entityId: string | null,
  before: AuditJson | undefined,
  after: AuditJson | undefined,
): AuditEntry {
  return {
    companyId: actor.companyId,
    actorId: actor.userId,
    actorRole: actor.role,
    action,
    entityType: "Payment",
    entityId,
    ...(before === undefined ? {} : { before }),
    ...(after === undefined ? {} : { after }),
    ip: actor.ip,
    userAgent: actor.userAgent,
  };
}

const cleanText = (value: string | null, max: number, path: string): string | null => {
  if (value === null) return null;
  const text = value.trim();
  if (text.length > max) throw invalid(path, "TOO_LONG");
  return text === "" ? null : text;
};

export async function getPayment(deps: PaymentsDeps, companyId: string, id: string): Promise<PaymentRecord> {
  const payment = await deps.payments.find(companyId, id);
  if (payment === null) throw notFound();
  return payment;
}

export function listPayments(deps: PaymentsDeps, companyId: string, query: PaymentListQuery): Promise<Page<PaymentRecord>> {
  return deps.payments.list(companyId, query);
}

/**
 * Moves every order of a fully paid invoice from INVOICED to PAID through the order status service.
 * A send that never finished syncing is completed first. Orders that are already PAID are skipped,
 * so it is safe to call again to repair a payment that stopped half way.
 */
export async function syncPaidOrders(deps: PaymentsDeps, actor: InvoicesActor, invoiceId: string): Promise<void> {
  const invoice = await getInvoice(deps, actor.companyId, invoiceId);
  if (invoice.status !== "PAID") throw new ApiError(409, "INVOICE_NOT_PAID", { status: invoice.status });

  await syncInvoicedOrders(deps, actor, invoiceId);
  for (const orderId of orderIdsOf(invoice)) {
    const order = await deps.orders.find(actor.companyId, orderId);
    if (order === null) throw new ApiError(404, "ORDER_NOT_FOUND", { orderId });
    if (order.status === "INVOICED") {
      await changeStatus(deps, ordersActor(actor), orderId, "PAID", { allowFinance: true, note: `Invoice ${invoice.number} paid` });
    }
  }
}

/**
 * Rolls the orders of an invoice that is no longer fully paid back from PAID to INVOICED through the
 * internal rollback. Orders in any other status are left alone, so it is safe to call again to repair a
 * payment void that stopped half way.
 */
export async function syncUnpaidOrders(deps: PaymentsDeps, actor: InvoicesActor, invoiceId: string, reason: string): Promise<void> {
  const invoice = await getInvoice(deps, actor.companyId, invoiceId);
  if (invoice.status === "PAID") throw new ApiError(409, "INVOICE_STILL_PAID");
  if (invoice.status === "DRAFT" || invoice.status === "VOID") throw new ApiError(409, "INVOICE_NOT_ISSUED", { status: invoice.status });

  for (const orderId of orderIdsOf(invoice)) {
    const order = await deps.orders.find(actor.companyId, orderId);
    if (order === null) throw new ApiError(404, "ORDER_NOT_FOUND", { orderId });
    if (order.status === "PAID") {
      await rollbackOrderStatus(deps, actor, orderId, "PAID", "INVOICED", `Invoice ${invoice.number} payment void: ${reason}`);
    }
  }
}

export async function recordPayment(
  deps: PaymentsDeps,
  actor: InvoicesActor,
  invoiceId: string,
  input: RecordPaymentInput,
): Promise<{ payment: PaymentRecord; invoice: InvoiceRecord }> {
  const invoice = await getInvoice(deps, actor.companyId, invoiceId);
  // No conversion in 7b: the payment must be in the invoice currency.
  if (input.currency !== invoice.currency) {
    throw new ApiError(400, "CURRENCY_MISMATCH", { expected: invoice.currency, received: input.currency });
  }
  if (input.amountMinor < 1n || input.amountMinor > MAX_MINOR) throw invalid("amountMinor", "OUT_OF_RANGE");
  if (Number.isNaN(input.paidAt.getTime())) throw invalid("paidAt", "INVALID_DATE");
  if (input.paidAt.getTime() > deps.now().getTime()) throw invalid("paidAt", "IN_THE_FUTURE");
  const reference = cleanText(input.reference, MAX_REFERENCE, "reference");
  const notes = cleanText(input.notes, MAX_NOTES, "notes");

  const result = await deps.payments.record(
    actor.companyId,
    invoiceId,
    {
      amountMinor: input.amountMinor,
      currency: input.currency,
      exchangeRateScaled: RATE_SCALE,
      appliedMinor: input.amountMinor,
      method: input.method,
      paidAt: input.paidAt,
      reference,
      notes,
      recordedById: actor.userId,
    },
    auditEntry(actor, "payment.record", null, undefined, {
      invoiceId,
      invoiceNumber: invoice.number,
      amountMinor: minorToJson(input.amountMinor),
      currency: input.currency,
      method: input.method,
      paidAt: input.paidAt.toISOString(),
      ...(reference === null ? {} : { reference }),
    }),
  );
  if (!result.ok) {
    if (result.reason === "NOT_FOUND") throw notFound();
    if (result.reason === "NOT_PAYABLE") throw new ApiError(409, "INVOICE_NOT_PAYABLE", { status: result.status });
    throw new ApiError(400, "OVERPAYMENT", { remainingMinor: minorToJson(result.remainingMinor) });
  }

  if (result.invoice.status === "PAID") await syncPaidOrders(deps, actor, invoiceId);
  return { payment: result.payment, invoice: await getInvoice(deps, actor.companyId, invoiceId) };
}

export async function voidPayment(
  deps: PaymentsDeps,
  actor: InvoicesActor,
  paymentId: string,
  reason: string,
): Promise<{ payment: PaymentRecord; invoice: InvoiceRecord }> {
  const cleanReason = reason.trim();
  if (cleanReason === "" || cleanReason.length > MAX_REASON) throw invalid("reason", "INVALID_LENGTH");

  const payment = await getPayment(deps, actor.companyId, paymentId);
  if (payment.voidedAt !== null) throw new ApiError(409, "PAYMENT_ALREADY_VOID");

  const invoice = await getInvoice(deps, actor.companyId, payment.invoiceId);
  if (invoice.status === "PAID") {
    // Expected: PAID (rolled back below) or INVOICED (the payment sync never finished). Anything else is a conflict.
    const orders = await Promise.all(orderIdsOf(invoice).map((orderId) => deps.orders.find(actor.companyId, orderId)));
    for (const order of orders) {
      if (order === null) throw new ApiError(404, "ORDER_NOT_FOUND");
      if (order.status !== "PAID" && order.status !== "INVOICED") {
        throw new ApiError(409, "ORDER_STATUS_MISMATCH", { orderId: order.id, expected: "PAID", status: order.status });
      }
    }
  }

  // The payment is voided first under the invoice lock, so the invoice status is re-derived from a stable
  // sum. The order rollback follows and can be repaired by calling syncUnpaidOrders again.
  const result = await deps.payments.voidPayment(
    actor.companyId,
    paymentId,
    { at: deps.now() },
    auditEntry(
      actor,
      "payment.void",
      paymentId,
      { invoiceId: payment.invoiceId, amountMinor: minorToJson(payment.amountMinor), currency: payment.currency, voided: false },
      { invoiceId: payment.invoiceId, voided: true, reason: cleanReason },
    ),
  );
  if (!result.ok) {
    if (result.reason === "NOT_FOUND") throw notFound();
    throw new ApiError(409, "PAYMENT_ALREADY_VOID");
  }

  if (result.previousInvoiceStatus === "PAID" && result.invoice.status !== "PAID" && result.invoice.status !== "VOID") {
    await syncUnpaidOrders(deps, actor, payment.invoiceId, cleanReason);
  }
  return { payment: result.payment, invoice: await getInvoice(deps, actor.companyId, payment.invoiceId) };
}

export async function paymentTotals(deps: PaymentsDeps, companyId: string, query: PaymentTotalsQuery): Promise<PaymentTotals> {
  if (Number.isNaN(query.from.getTime()) || Number.isNaN(query.to.getTime())) throw invalid("period", "INVALID_DATE");
  if (query.from.getTime() > query.to.getTime()) throw invalid("period", "FROM_AFTER_TO");

  const rows = [...(await deps.payments.totals(companyId, query))].sort(
    (a, b) => a.clientName.localeCompare(b.clientName) || a.clientId.localeCompare(b.clientId) || a.currency.localeCompare(b.currency),
  );
  const perCurrency = new Map<Currency, CurrencyTotals>();
  for (const row of rows) {
    const block = perCurrency.get(row.currency) ?? { currency: row.currency, receivedMinor: 0n, pendingMinor: 0n };
    block.receivedMinor += row.receivedMinor;
    block.pendingMinor += row.pendingMinor;
    perCurrency.set(row.currency, block);
  }
  const byCurrency = [...perCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency));
  return { rows, byCurrency };
}