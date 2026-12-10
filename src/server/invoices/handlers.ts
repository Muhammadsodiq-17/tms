import { notFound, parseId } from "@/server/domain/http";
import type { AppLocale } from "@/lib/i18n/locales";
import { requireFinance } from "@/server/finance/access";
import { invoiceJson, invoiceSummaryJson } from "@/server/finance/json";
import type { FinanceDeps } from "@/server/finance/ports";
import { assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import { buildInvoicePdf } from "./pdf";
import { createInvoiceSchema, parseInvoiceListParams, toInvoiceFields, toInvoicePatch, updateInvoiceSchema, voidSchema } from "./schema";
import { createInvoice, getInvoice, listInvoices, sendInvoice, updateInvoice, voidInvoice } from "./service";
import { requireWritable } from "@/server/plans/writable";

export function handleListInvoices(request: Request, deps: FinanceDeps): Promise<Response> {
  return handle(async () => {
    const actor = await requireFinance(request, deps, "VIEW");
    const now = deps.now();
    const page = await listInvoices(deps, actor.companyId, parseInvoiceListParams(new URL(request.url).searchParams, now));
    return jsonResponse({ items: page.items.map((invoice) => invoiceSummaryJson(invoice, now)), total: page.total });
  });
}

/** Creates a DRAFT. Order items must be DELIVERED, of this client and currency, and not on another live invoice. */
export function handleCreateInvoice(request: Request, deps: FinanceDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireFinance(request, deps, "EDIT");
    await requireWritable(request, deps, actor);
    const fields = toInvoiceFields(await readJson(request, createInvoiceSchema));
    return jsonResponse({ invoice: invoiceJson(await createInvoice(deps, actor, fields), deps.now()) }, 201);
  });
}

export function handleGetInvoice(request: Request, deps: FinanceDeps, id: string): Promise<Response> {
  return handle(async () => {
    const actor = await requireFinance(request, deps, "VIEW");
    return jsonResponse({ invoice: invoiceJson(await getInvoice(deps, actor.companyId, parseId(id)), deps.now()) });
  });
}

/** Only a DRAFT can be changed; anything else answers 409 INVOICE_LOCKED. */
export function handleUpdateInvoice(request: Request, deps: FinanceDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireFinance(request, deps, "EDIT");
    await requireWritable(request, deps, actor);
    const invoiceId = parseId(id);
    const patch = toInvoicePatch(await readJson(request, updateInvoiceSchema));
    return jsonResponse({ invoice: invoiceJson(await updateInvoice(deps, actor, invoiceId, patch), deps.now()) });
  });
}

export function handleSendInvoice(request: Request, deps: FinanceDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireFinance(request, deps, "EDIT");
    await requireWritable(request, deps, actor);
    return jsonResponse({ invoice: invoiceJson(await sendInvoice(deps, actor, parseId(id)), deps.now()) });
  });
}

/** Voiding takes the FINANCE DELETE permission and a reason; it is refused while an active payment exists. */
export function handleVoidInvoice(request: Request, deps: FinanceDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireFinance(request, deps, "DELETE");
    await requireWritable(request, deps, actor);
    const invoiceId = parseId(id);
    const body = await readJson(request, voidSchema);
    return jsonResponse({ invoice: invoiceJson(await voidInvoice(deps, actor, invoiceId, body.reason), deps.now()) });
  });
}

/** ?lang=ru|en picks the digit grouping of the amounts; anything else is uz. Labels are English on purpose. */
function pdfLocale(request: Request): AppLocale {
  const lang = new URL(request.url).searchParams.get("lang");
  return lang === "ru" || lang === "en" ? lang : "uz";
}

export function handleInvoicePdf(request: Request, deps: FinanceDeps, id: string): Promise<Response> {
  return handle(async () => {
    const actor = await requireFinance(request, deps, "VIEW");
    const invoice = await getInvoice(deps, actor.companyId, parseId(id));
    const parties = await deps.pdfParties.load(actor.companyId, invoice.clientId);
    if (parties === null) throw notFound();
    const bytes = await buildInvoicePdf(
      {
        company: parties.company,
        client: parties.client,
        invoice: {
          number: invoice.number,
          status: invoice.status,
          currency: invoice.currency,
          issueDate: invoice.issueDate,
          dueDate: invoice.dueDate,
          subtotalMinor: invoice.subtotalMinor,
          taxRateBps: invoice.taxRateBps,
          taxMinor: invoice.taxMinor,
          totalMinor: invoice.totalMinor,
          paidMinor: invoice.paidMinor,
          notes: invoice.notes,
        },
        items: invoice.items.map((item) => ({
          description: item.description,
          quantity: item.quantity,
          unitPriceMinor: item.unitPriceMinor,
          totalMinor: item.totalMinor,
        })),
        locale: pdfLocale(request),
      },
      deps.now(),
    );
    const safeNumber = invoice.number.replace(/[^A-Za-z0-9-]+/g, "_");
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "content-type": "application/pdf",
        "content-length": String(bytes.length),
        "content-disposition": `attachment; filename="invoice-${safeNumber}.pdf"`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    });
  });
}
