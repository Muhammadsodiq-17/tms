import { parseId } from "@/server/domain/http";
import { requireFinance } from "@/server/finance/access";
import { currencyTotalsJson, invoiceJson, paymentJson, totalsRowJson } from "@/server/finance/json";
import type { FinanceDeps } from "@/server/finance/ports";
import { assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import { parsePaymentListParams, parsePaymentTotalsParams, recordPaymentSchema, toRecordPaymentInput, voidPaymentSchema } from "./schema";
import { getPayment, listPayments, paymentTotals, recordPayment, voidPayment } from "./service";
import { requireWritable } from "@/server/plans/writable";

export function handleListPayments(request: Request, deps: FinanceDeps): Promise<Response> {
  return handle(async () => {
    const actor = await requireFinance(request, deps, "VIEW");
    const page = await listPayments(deps, actor.companyId, parsePaymentListParams(new URL(request.url).searchParams));
    return jsonResponse({ items: page.items.map(paymentJson), total: page.total });
  });
}

/**
 * Received and pending per period, per client and per currency. Currencies are never added together:
 * `byCurrency` has one block per currency. Without ?from=&to= the current UTC month is used.
 */
export function handlePaymentSummary(request: Request, deps: FinanceDeps): Promise<Response> {
  return handle(async () => {
    const actor = await requireFinance(request, deps, "VIEW");
    const query = parsePaymentTotalsParams(new URL(request.url).searchParams, deps.now());
    const totals = await paymentTotals(deps, actor.companyId, query);
    return jsonResponse({
      period: { from: query.from.toISOString().slice(0, 10), to: query.to.toISOString().slice(0, 10) },
      clientId: query.clientId,
      rows: totals.rows.map(totalsRowJson),
      byCurrency: totals.byCurrency.map(currencyTotalsJson),
    });
  });
}

export function handleGetPayment(request: Request, deps: FinanceDeps, id: string): Promise<Response> {
  return handle(async () => {
    const actor = await requireFinance(request, deps, "VIEW");
    return jsonResponse({ payment: paymentJson(await getPayment(deps, actor.companyId, parseId(id))) });
  });
}

/**
 * Records a payment on an issued invoice. The applied amount and the rate are never read from the body.
 * 400 OVERPAYMENT (with remainingMinor), 400 CURRENCY_MISMATCH, 409 INVOICE_NOT_PAYABLE come from the service.
 */
export function handleRecordPayment(request: Request, deps: FinanceDeps, invoiceId: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireFinance(request, deps, "EDIT");
    await requireWritable(request, deps, actor);
    const id = parseId(invoiceId);
    const body = await readJson(request, recordPaymentSchema);
    const result = await recordPayment(deps, actor, id, toRecordPaymentInput(body, deps.now()));
    return jsonResponse({ payment: paymentJson(result.payment), invoice: invoiceJson(result.invoice, deps.now()) }, 201);
  });
}

/** Voiding takes the FINANCE DELETE permission and a reason; the invoice status is derived again. */
export function handleVoidPayment(request: Request, deps: FinanceDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireFinance(request, deps, "DELETE");
    await requireWritable(request, deps, actor);
    const paymentId = parseId(id);
    const body = await readJson(request, voidPaymentSchema);
    const result = await voidPayment(deps, actor, paymentId, body.reason);
    return jsonResponse({ payment: paymentJson(result.payment), invoice: invoiceJson(result.invoice, deps.now()) });
  });
}
