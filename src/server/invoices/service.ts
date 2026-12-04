import type { InvoiceStatus } from "@prisma/client";
import { applyBps, minorToJson } from "@/lib/money";
import { notFound } from "@/server/domain/http";
import type { Page } from "@/server/domain/ports";
import { ApiError } from "@/server/http";
import type { OrderRecord, OrdersActor } from "@/server/orders/ports";
import { changeStatus } from "@/server/orders/service";
import type { AuditEntry, AuditJson } from "@/server/ports";
import { rollbackOrderStatus } from "./order-rollback";
import type {
  InvoiceContent,
  InvoiceFields,
  InvoiceItemInput,
  InvoiceItemRecord,
  InvoiceListQuery,
  InvoicePatch,
  InvoiceRecord,
  InvoiceSummary,
  InvoicesActor,
  InvoicesDeps,
  NewInvoiceItem,
} from "./ports";

const MAX_ITEMS = 100;
const MAX_QUANTITY = 1_000_000;
const MAX_MINOR = 10n ** 15n;
const MAX_DESCRIPTION = 300;
const MAX_NOTES = 1000;
const MAX_REASON = 300;

const invalid = (path: string, message: string): ApiError =>
  new ApiError(400, "VALIDATION_FAILED", { issues: [{ path, message }] });

/** Status of an issued invoice, derived from the sum of its active payments. */
export function deriveInvoiceStatus(totalMinor: bigint, paidMinor: bigint): "SENT" | "PARTIAL" | "PAID" {
  if (paidMinor <= 0n) return "SENT";
  return paidMinor >= totalMinor ? "PAID" : "PARTIAL";
}

export function isOverdue(invoice: { status: InvoiceStatus; dueDate: Date | null }, now: Date): boolean {
  return (
    (invoice.status === "SENT" || invoice.status === "PARTIAL") &&
    invoice.dueDate !== null &&
    invoice.dueDate.getTime() < now.getTime()
  );
}

const orderIdsOf = (items: ReadonlyArray<{ orderId: string | null }>): string[] =>
  items.flatMap((item) => (item.orderId === null ? [] : [item.orderId]));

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
    entityType: "Invoice",
    entityId,
    ...(before === undefined ? {} : { before }),
    ...(after === undefined ? {} : { after }),
    ip: actor.ip,
    userAgent: actor.userAgent,
  };
}

const invoiceSnapshot = (invoice: InvoiceSummary): AuditJson => ({
  number: invoice.number,
  status: invoice.status,
  clientId: invoice.clientId,
  currency: invoice.currency,
  subtotalMinor: minorToJson(invoice.subtotalMinor),
  taxRateBps: invoice.taxRateBps,
  taxMinor: minorToJson(invoice.taxMinor),
  totalMinor: minorToJson(invoice.totalMinor),
});

const contentSnapshot = (content: InvoiceContent): AuditJson => ({
  clientId: content.clientId,
  currency: content.currency,
  subtotalMinor: minorToJson(content.subtotalMinor),
  taxRateBps: content.taxRateBps,
  taxMinor: minorToJson(content.taxMinor),
  totalMinor: minorToJson(content.totalMinor),
  orderIds: orderIdsOf(content.items),
});

async function resolveItems(
  deps: InvoicesDeps,
  actor: InvoicesActor,
  fields: InvoiceFields,
  excludeInvoiceId: string | null,
): Promise<NewInvoiceItem[]> {
  const { items } = fields;
  if (items.length === 0) throw invalid("items", "REQUIRED");
  if (items.length > MAX_ITEMS) throw invalid("items", "TOO_MANY");

  const orderIds = items.flatMap((item) => (item.kind === "order" ? [item.orderId] : []));
  if (new Set(orderIds).size !== orderIds.length) throw invalid("items", "DUPLICATE_ORDER");

  const orders = new Map<string, OrderRecord>();
  const found = await Promise.all(
    orderIds.map(async (orderId) => [orderId, await deps.orders.find(actor.companyId, orderId)] as const),
  );
  for (const [orderId, order] of found) {
    if (order === null) throw new ApiError(404, "ORDER_NOT_FOUND", { orderId });
    orders.set(orderId, order);
  }
  if (orderIds.length > 0) {
    const taken = await deps.invoices.orderIdsOnActiveInvoices(actor.companyId, orderIds, excludeInvoiceId);
    if (taken.length > 0) throw new ApiError(409, "ORDER_ALREADY_INVOICED", { orderIds: taken });
  }

  return items.map((item, index): NewInvoiceItem => {
    if (item.kind === "order") {
      const order = orders.get(item.orderId);
      if (order === undefined) throw new ApiError(404, "ORDER_NOT_FOUND", { orderId: item.orderId });
      if (order.clientId !== fields.clientId) throw new ApiError(400, "ORDER_CLIENT_MISMATCH", { orderId: order.id });
      if (order.currency !== fields.currency) throw new ApiError(400, "CURRENCY_MISMATCH", { orderId: order.id });
      if (order.status !== "DELIVERED") throw new ApiError(409, "ORDER_NOT_DELIVERED", { orderId: order.id, status: order.status });
      return {
        orderId: order.id,
        description: `${order.number}: ${order.originCity} - ${order.destinationCity}`,
        quantity: 1,
        unitPriceMinor: order.priceMinor,
        totalMinor: order.priceMinor,
        sortOrder: index,
      };
    }
    const description = item.description.trim();
    if (description === "" || description.length > MAX_DESCRIPTION) throw invalid(`items.${index}.description`, "INVALID_LENGTH");
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_QUANTITY) {
      throw invalid(`items.${index}.quantity`, "OUT_OF_RANGE");
    }
    if (item.unitPriceMinor < 1n || item.unitPriceMinor > MAX_MINOR) throw invalid(`items.${index}.unitPriceMinor`, "OUT_OF_RANGE");
    return {
      orderId: null,
      description,
      quantity: item.quantity,
      unitPriceMinor: item.unitPriceMinor,
      totalMinor: item.unitPriceMinor * BigInt(item.quantity),
      sortOrder: index,
    };
  });
}

async function resolveContent(
  deps: InvoicesDeps,
  actor: InvoicesActor,
  fields: InvoiceFields,
  excludeInvoiceId: string | null,
): Promise<InvoiceContent> {
  const client = await deps.clients.findById(actor.companyId, fields.clientId);
  if (client === null) throw new ApiError(404, "CLIENT_NOT_FOUND");
  if (!client.isActive) throw new ApiError(400, "CLIENT_INACTIVE");

  if (Number.isNaN(fields.issueDate.getTime())) throw invalid("issueDate", "INVALID_DATE");
  if (fields.dueDate !== null) {
    if (Number.isNaN(fields.dueDate.getTime())) throw invalid("dueDate", "INVALID_DATE");
    if (fields.dueDate.getTime() < fields.issueDate.getTime()) throw invalid("dueDate", "BEFORE_ISSUE_DATE");
  }
  if (!Number.isInteger(fields.taxRateBps) || fields.taxRateBps < 0 || fields.taxRateBps > 10_000) {
    throw invalid("taxRateBps", "OUT_OF_RANGE");
  }
  const notes = fields.notes === null ? null : fields.notes.trim();
  if (notes !== null && notes.length > MAX_NOTES) throw invalid("notes", "TOO_LONG");

  const items = await resolveItems(deps, actor, fields, excludeInvoiceId);
  const subtotalMinor = items.reduce((sum, item) => sum + item.totalMinor, 0n);
  if (subtotalMinor > MAX_MINOR) throw invalid("items", "TOTAL_TOO_LARGE");
  const taxMinor = applyBps(subtotalMinor, fields.taxRateBps);
  const totalMinor = subtotalMinor + taxMinor;
  if (totalMinor <= 0n) throw invalid("items", "TOTAL_MUST_BE_POSITIVE");

  const exchangeRateScaled = await deps.invoices.exchangeRateSnapshot(actor.companyId, fields.currency);
  if (exchangeRateScaled === null) throw new ApiError(409, "EXCHANGE_RATE_MISSING", { currency: fields.currency });

  return {
    clientId: fields.clientId,
    currency: fields.currency,
    exchangeRateScaled,
    issueDate: fields.issueDate,
    dueDate: fields.dueDate,
    subtotalMinor,
    taxRateBps: fields.taxRateBps,
    taxMinor,
    totalMinor,
    notes: notes === "" ? null : notes,
    items,
  };
}

const toInput = (item: InvoiceItemRecord): InvoiceItemInput =>
  item.orderId !== null
    ? { kind: "order", orderId: item.orderId }
    : { kind: "line", description: item.description, quantity: item.quantity, unitPriceMinor: item.unitPriceMinor };

export async function getInvoice(deps: InvoicesDeps, companyId: string, id: string): Promise<InvoiceRecord> {
  const invoice = await deps.invoices.find(companyId, id);
  if (invoice === null) throw notFound();
  return invoice;
}

export function listInvoices(deps: InvoicesDeps, companyId: string, query: InvoiceListQuery): Promise<Page<InvoiceSummary>> {
  return deps.invoices.list(companyId, query);
}

export async function createInvoice(deps: InvoicesDeps, actor: InvoicesActor, fields: InvoiceFields): Promise<InvoiceRecord> {
  const content = await resolveContent(deps, actor, fields, null);
  return deps.invoices.create(
    actor.companyId,
    content,
    deps.now().getUTCFullYear(),
    auditEntry(actor, "invoice.create", null, undefined, contentSnapshot(content)),
  );
}

export async function updateInvoice(
  deps: InvoicesDeps,
  actor: InvoicesActor,
  id: string,
  patch: InvoicePatch,
): Promise<InvoiceRecord> {
  const existing = await getInvoice(deps, actor.companyId, id);
  if (existing.status !== "DRAFT") throw new ApiError(409, "INVOICE_LOCKED", { status: existing.status });

  const fields: InvoiceFields = {
    clientId: patch.clientId ?? existing.clientId,
    currency: patch.currency ?? existing.currency,
    issueDate: patch.issueDate ?? existing.issueDate,
    dueDate: patch.dueDate !== undefined ? patch.dueDate : existing.dueDate,
    taxRateBps: patch.taxRateBps ?? existing.taxRateBps,
    notes: patch.notes !== undefined ? patch.notes : existing.notes,
    items: patch.items ?? existing.items.map(toInput),
  };
  const content = await resolveContent(deps, actor, fields, id);
  const result = await deps.invoices.updateDraft(
    actor.companyId,
    id,
    content,
    auditEntry(actor, "invoice.update", id, invoiceSnapshot(existing), contentSnapshot(content)),
  );
  if (result.ok) return result.invoice;
  if (result.reason === "NOT_FOUND") throw notFound();
  throw new ApiError(409, "INVOICE_LOCKED");
}

/**
 * Moves every order of an issued invoice from DELIVERED to INVOICED through the order status service.
 * Orders that are already INVOICED or PAID are skipped, so it is safe to call again to repair a send
 * that stopped half way.
 */
export async function syncInvoicedOrders(deps: InvoicesDeps, actor: InvoicesActor, id: string): Promise<void> {
  const invoice = await getInvoice(deps, actor.companyId, id);
  if (invoice.status === "DRAFT" || invoice.status === "VOID") {
    throw new ApiError(409, "INVOICE_NOT_ISSUED", { status: invoice.status });
  }
  for (const orderId of orderIdsOf(invoice.items)) {
    const order = await deps.orders.find(actor.companyId, orderId);
    if (order === null) throw new ApiError(404, "ORDER_NOT_FOUND", { orderId });
    if (order.status === "DELIVERED") {
      await changeStatus(deps, ordersActor(actor), orderId, "INVOICED", {
        allowFinance: true,
        note: `Invoice ${invoice.number}`,
      });
    }
  }
}

/**
 * Rolls the orders of a VOID invoice back from INVOICED to DELIVERED through the internal rollback.
 * Orders in any other status are left alone, and so are orders that now sit on another active invoice,
 * so it is safe to call again to repair a void that stopped half way.
 */
export async function syncVoidedOrders(deps: InvoicesDeps, actor: InvoicesActor, id: string, reason: string): Promise<void> {
  const invoice = await getInvoice(deps, actor.companyId, id);
  if (invoice.status !== "VOID") throw new ApiError(409, "INVOICE_NOT_VOID", { status: invoice.status });
  const orderIds = orderIdsOf(invoice.items);
  if (orderIds.length === 0) return;

  const busy = new Set(await deps.invoices.orderIdsOnActiveInvoices(actor.companyId, orderIds, id));
  for (const orderId of orderIds) {
    if (busy.has(orderId)) continue;
    const order = await deps.orders.find(actor.companyId, orderId);
    if (order === null) throw new ApiError(404, "ORDER_NOT_FOUND", { orderId });
    if (order.status === "INVOICED") {
      await rollbackOrderStatus(deps, actor, orderId, "INVOICED", "DELIVERED", `Invoice ${invoice.number} void: ${reason}`);
    }
  }
}

export async function sendInvoice(deps: InvoicesDeps, actor: InvoicesActor, id: string): Promise<InvoiceRecord> {
  const invoice = await getInvoice(deps, actor.companyId, id);
  if (invoice.status !== "DRAFT") throw new ApiError(409, "INVOICE_NOT_DRAFT", { status: invoice.status });

  const orders = await Promise.all(orderIdsOf(invoice.items).map((orderId) => deps.orders.find(actor.companyId, orderId)));
  for (const order of orders) {
    if (order === null) throw new ApiError(404, "ORDER_NOT_FOUND");
    if (order.status !== "DELIVERED") throw new ApiError(409, "ORDER_NOT_DELIVERED", { orderId: order.id, status: order.status });
  }
  const exchangeRateScaled = await deps.invoices.exchangeRateSnapshot(actor.companyId, invoice.currency);
  if (exchangeRateScaled === null) throw new ApiError(409, "EXCHANGE_RATE_MISSING", { currency: invoice.currency });

  // The invoice is claimed first (compare-and-set), so two parallel sends cannot both pass; SENT also
  // keeps its orders off other invoices, so a failure in the order sync below can be repaired by
  // calling syncInvoicedOrders again.
  const result = await deps.invoices.markSent(
    actor.companyId,
    id,
    { sentAt: deps.now(), exchangeRateScaled },
    auditEntry(actor, "invoice.send", id, invoiceSnapshot(invoice), {
      ...(invoiceSnapshot({ ...invoice, status: "SENT" }) as Record<string, AuditJson>),
      orderIds: orderIdsOf(invoice.items),
    }),
  );
  if (!result.ok) {
    if (result.reason === "NOT_FOUND") throw notFound();
    throw new ApiError(409, "INVOICE_NOT_DRAFT");
  }
  await syncInvoicedOrders(deps, actor, id);
  return getInvoice(deps, actor.companyId, id);
}

export async function voidInvoice(
  deps: InvoicesDeps,
  actor: InvoicesActor,
  id: string,
  reason: string,
): Promise<InvoiceRecord> {
  const cleanReason = reason.trim();
  if (cleanReason === "" || cleanReason.length > MAX_REASON) throw invalid("reason", "INVALID_LENGTH");

  const invoice = await getInvoice(deps, actor.companyId, id);
  if (invoice.status === "VOID" || invoice.status === "PAID") {
    throw new ApiError(409, "INVOICE_NOT_VOIDABLE", { status: invoice.status });
  }
  if (invoice.paidMinor > 0n) throw new ApiError(409, "HAS_ACTIVE_PAYMENTS");

  if (invoice.status !== "DRAFT") {
    // Expected: INVOICED (rolled back below) or DELIVERED (the send never finished syncing). Anything else is a conflict.
    const orders = await Promise.all(orderIdsOf(invoice.items).map((orderId) => deps.orders.find(actor.companyId, orderId)));
    for (const order of orders) {
      if (order === null) throw new ApiError(404, "ORDER_NOT_FOUND");
      if (order.status !== "INVOICED" && order.status !== "DELIVERED") {
        throw new ApiError(409, "ORDER_STATUS_MISMATCH", { orderId: order.id, expected: "INVOICED", status: order.status });
      }
    }
  }

  // The invoice is voided first under the repo's lock (no active payments, status check), so a payment
  // that races in can never leave rolled-back orders behind a live invoice. The order rollback follows and
  // can be repaired by calling syncVoidedOrders again.
  const result = await deps.invoices.voidInvoice(
    actor.companyId,
    id,
    deps.now(),
    auditEntry(actor, "invoice.void", id, invoiceSnapshot(invoice), {
      ...(invoiceSnapshot({ ...invoice, status: "VOID" }) as Record<string, AuditJson>),
      reason: cleanReason,
    }),
  );
  if (!result.ok) {
    if (result.reason === "NOT_FOUND") throw notFound();
    throw new ApiError(409, result.reason === "HAS_PAYMENTS" ? "HAS_ACTIVE_PAYMENTS" : "INVOICE_NOT_VOIDABLE");
  }
  await syncVoidedOrders(deps, actor, id, cleanReason);
  return getInvoice(deps, actor.companyId, id);
}