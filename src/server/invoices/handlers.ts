import type { PermissionAction } from "@prisma/client";
import { minorToJson } from "@/lib/money";
import { requirePermission } from "@/server/auth/guards";
import { parseId } from "@/server/domain/http";
import { ApiError, assertSameOrigin, getRequestMeta, handle, jsonResponse, readJson } from "@/server/http";
import type { InvoiceRecord, InvoiceSummary, InvoicesActor, InvoicesDeps } from "./ports";
import {
  createInvoiceSchema,
  parseInvoiceListParams,
  toInvoiceFields,
  toInvoicePatch,
  updateInvoiceSchema,
  voidSchema,
} from "./schema";
import { createInvoice, getInvoice, isOverdue, listInvoices, sendInvoice, updateInvoice, voidInvoice } from "./service";

const iso = (date: Date | null): string | null => (date === null ? null : date.toISOString());
const day = (date: Date | null): string | null => (date === null ? null : date.toISOString().slice(0, 10));

export function invoiceSummaryJson(invoice: InvoiceSummary, now: Date) {
  return {
    id: invoice.id,
    number: invoice.number,
    clientId: invoice.clientId,
    clientName: invoice.clientName,
    status: invoice.status,
    overdue: isOverdue(invoice, now),
    currency: invoice.currency,
    exchangeRateScaled: minorToJson(invoice.exchangeRateScaled),
    issueDate: day(invoice.issueDate),
    dueDate: day(invoice.dueDate),
    subtotalMinor: minorToJson(invoice.subtotalMinor),
    taxRateBps: invoice.taxRateBps,
    taxMinor: minorToJson(invoice.taxMinor),
    totalMinor: minorToJson(invoice.totalMinor),
    paidMinor: minorToJson(invoice.paidMinor),
    balanceMinor: minorToJson(invoice.totalMinor - invoice.paidMinor),
    notes: invoice.notes,
    sentAt: iso(invoice.sentAt),
    voidedAt: iso(invoice.voidedAt),
    createdAt: iso(invoice.createdAt),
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

/**
 * FINANCE area, checked on the server with the permission matrix, and never a driver whatever the matrix
 * says. The company and the user come from the session, never from the request.
 */
export async function requireFinanceActor(
  request: Request,
  deps: InvoicesDeps,
  action: PermissionAction,
): Promise<InvoicesActor> {
  const ctx = await requirePermission("FINANCE", action)(request, deps);
  if (ctx.role === "DRIVER") throw new ApiError(403, "FORBIDDEN");
  const meta = getRequestMeta(request);
  return { companyId: ctx.companyId, userId: ctx.userId, role: ctx.role, ip: meta.ip, userAgent: meta.userAgent };
}

export function handleListInvoices(request: Request, deps: InvoicesDeps): Promise<Response> {
  return handle(async () => {
    const actor = await requireFinanceActor(request, deps, "VIEW");
    const now = deps.now();
    const page = await listInvoices(deps, actor.companyId, parseInvoiceListParams(new URL(request.url).searchParams, now));
    return jsonResponse({ items: page.items.map((invoice) => invoiceSummaryJson(invoice, now)), total: page.total });
  });
}

export function handleGetInvoice(request: Request, deps: InvoicesDeps, id: string): Promise<Response> {
  return handle(async () => {
    const actor = await requireFinanceActor(request, deps, "VIEW");
    const invoice = await getInvoice(deps, actor.companyId, parseId(id));
    return jsonResponse({ invoice: invoiceJson(invoice, deps.now()) });
  });
}

export function handleCreateInvoice(request: Request, deps: InvoicesDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireFinanceActor(request, deps, "EDIT");
    const body = await readJson(request, createInvoiceSchema);
    const invoice = await createInvoice(deps, actor, toInvoiceFields(body));
    return jsonResponse({ invoice: invoiceJson(invoice, deps.now()) }, 201);
  });
}

export function handleUpdateInvoice(request: Request, deps: InvoicesDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireFinanceActor(request, deps, "EDIT");
    const recordId = parseId(id);
    const body = await readJson(request, updateInvoiceSchema);
    const invoice = await updateInvoice(deps, actor, recordId, toInvoicePatch(body));
    return jsonResponse({ invoice: invoiceJson(invoice, deps.now()) });
  });
}

export function handleSendInvoice(request: Request, deps: InvoicesDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireFinanceActor(request, deps, "EDIT");
    const invoice = await sendInvoice(deps, actor, parseId(id));
    return jsonResponse({ invoice: invoiceJson(invoice, deps.now()) });
  });
}

/** Voiding is a destructive step, so it needs FINANCE DELETE, not just EDIT. */
export function handleVoidInvoice(request: Request, deps: InvoicesDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireFinanceActor(request, deps, "DELETE");
    const recordId = parseId(id);
    const body = await readJson(request, voidSchema);
    const invoice = await voidInvoice(deps, actor, recordId, body.reason);
    return jsonResponse({ invoice: invoiceJson(invoice, deps.now()) });
  });
}