import type { Currency, InvoiceStatus, OrderStatus, Role } from "@prisma/client";
import { RATE_SCALE } from "@/lib/money";
import type { FinanceDeps } from "@/server/finance/ports";
import { jsonResponse } from "@/server/http";
import {
  handleCreateInvoice, handleGetInvoice, handleInvoicePdf, handleListInvoices, handleSendInvoice, handleUpdateInvoice, handleVoidInvoice,
} from "@/server/invoices/handlers";
import type {
  InvoiceContent, InvoiceItemRecord, InvoiceRecord, InvoiceRepo, InvoiceSummary, NewInvoiceItem,
} from "@/server/invoices/ports";
import { deriveInvoiceStatus, isOverdue } from "@/server/invoices/service";
import type { OrderRecord, OrderRepo } from "@/server/orders/ports";
import {
  handleGetPayment, handleListPayments, handlePaymentSummary, handleRecordPayment, handleVoidPayment,
} from "@/server/payments/handlers";
import type { PaymentRecord, PaymentRepo, PaymentTotalsRow } from "@/server/payments/ports";
import type { AuditEntry } from "@/server/ports";
import { createDomainWorld, type DomainWorld } from "./domain";
import { jsonRequest, type RequestOptions } from "./memory";

export const json = async <T>(response: Response): Promise<T> => (await response.json()) as T;

export interface FinSetup {
  companyId: string;
  ownerId: string;
  cookie: string;
  clientId: string;
  clientName: string;
}

export interface AddInvoiceOptions {
  status?: InvoiceStatus;
  totalMinor?: bigint;
  currency?: Currency;
  orderIds?: string[];
  issueDate?: Date;
  dueDate?: Date | null;
}

export interface FinanceWorld {
  dw: DomainWorld;
  deps: FinanceDeps;
  audit: AuditEntry[];
  orderEvents: Array<{ orderId: string; from: OrderStatus; to: OrderStatus }>;
  call(method: string, path: string, options?: RequestOptions): Promise<Response>;
  raw(method: string, path: string, init: { cookie?: string; body?: string; contentType?: string }): Promise<Response>;
  setup(name: string, phone: string): Promise<FinSetup>;
  login(setup: FinSetup, role: Role, phone: string): Promise<{ userId: string; cookie: string }>;
  addOrder(setup: FinSetup, status?: OrderStatus, overrides?: Partial<OrderRecord>): OrderRecord;
  addInvoice(setup: FinSetup, options?: AddInvoiceOptions): InvoiceRecord;
  setRate(companyId: string, currency: Currency, rateScaled: bigint): void;
  orderStatus(orderId: string): OrderStatus;
  setOrderStatus(orderId: string, status: OrderStatus): void;
  invoice(id: string): InvoiceRecord;
  payment(id: string): PaymentRecord;
}

const unused = (): never => {
  throw new Error("not used in finance route tests");
};

export function createFinanceWorld(): FinanceWorld {
  const dw = createDomainWorld();
  const audit: AuditEntry[] = [];
  const orderEvents: FinanceWorld["orderEvents"] = [];
  const orderRows = new Map<string, OrderRecord>();
  const invoiceRows = new Map<string, InvoiceRecord>();
  const paymentRows = new Map<string, PaymentRecord>();
  const rates = new Map<string, bigint>();
  const counters = new Map<string, number>();
  let seq = 0;
  const nextId = (prefix: string): string => {
    seq += 1;
    return `${prefix}_f${seq}`;
  };

  const activePaid = (invoiceId: string): bigint =>
    [...paymentRows.values()]
      .filter((payment) => payment.invoiceId === invoiceId && payment.voidedAt === null)
      .reduce((sum, payment) => sum + payment.appliedMinor, 0n);
  const view = (row: InvoiceRecord): InvoiceRecord => ({ ...row, paidMinor: activePaid(row.id), items: row.items.map((item) => ({ ...item })) });
  const ownInvoice = (companyId: string, id: string): InvoiceRecord | null => {
    const row = invoiceRows.get(id);
    return row !== undefined && row.companyId === companyId ? row : null;
  };
  const ownPayment = (companyId: string, id: string): PaymentRecord | null => {
    const row = paymentRows.get(id);
    return row !== undefined && row.companyId === companyId ? row : null;
  };
  const toItems = (invoiceId: string, items: readonly NewInvoiceItem[]): InvoiceItemRecord[] =>
    items.map((item, index) => ({ ...item, id: `${invoiceId}_item${index}` }));

  const orders: OrderRepo = {
    list: unused,
    events: unused,
    create: unused,
    update: unused,
    assign: unused,
    activeTrips: unused,
    scheduleTrips: unused,
    async find(companyId, id) {
      const row = orderRows.get(id);
      return row !== undefined && row.companyId === companyId ? { ...row } : null;
    },
    async transition(companyId, id, change) {
      const row = orderRows.get(id);
      if (row === undefined || row.companyId !== companyId) return { ok: false, reason: "NOT_FOUND" };
      if (row.status !== change.from) return { ok: false, reason: "STALE" };
      row.status = change.to;
      orderEvents.push({ orderId: id, from: change.from, to: change.to });
      return { ok: true, order: { ...row } };
    },
  };

  const invoices: InvoiceRepo = {
    async list(companyId, query) {
      const rows = [...invoiceRows.values()]
        .filter(
          (row) =>
            row.companyId === companyId &&
            (query.status === null || row.status === query.status) &&
            (query.clientId === null || row.clientId === query.clientId) &&
            (query.q === null || row.number.toLowerCase().includes(query.q.toLowerCase())) &&
            (query.from === null || row.issueDate.getTime() >= query.from.getTime()) &&
            (query.to === null || row.issueDate.getTime() <= query.to.getTime()) &&
            (!query.overdueOnly || isOverdue(row, query.now)),
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
      const items: InvoiceSummary[] = rows.slice(query.offset, query.offset + query.limit).map((row) => {
        const { items: _items, ...summary } = view(row);
        return summary;
      });
      return { items, total: rows.length };
    },
    async find(companyId, id) {
      const row = ownInvoice(companyId, id);
      return row === null ? null : view(row);
    },
    async create(companyId, content, year, entry) {
      const sequence = (counters.get(companyId) ?? 0) + 1;
      counters.set(companyId, sequence);
      const id = nextId("invoice");
      const client = await dw.deps.clients.findById(companyId, content.clientId);
      const record: InvoiceRecord = {
        id, companyId, number: `INV-${year}-${String(sequence).padStart(6, "0")}`, clientId: content.clientId, clientName: client === null ? "" : client.name,
        status: "DRAFT", currency: content.currency, exchangeRateScaled: content.exchangeRateScaled, issueDate: content.issueDate, dueDate: content.dueDate,
        subtotalMinor: content.subtotalMinor, taxRateBps: content.taxRateBps, taxMinor: content.taxMinor, totalMinor: content.totalMinor, paidMinor: 0n,
        notes: content.notes, sentAt: null, voidedAt: null, createdAt: dw.deps.now(), items: toItems(id, content.items),
      };
      invoiceRows.set(id, record);
      audit.push({ ...entry, entityId: id });
      return view(record);
    },
    async updateDraft(companyId, id, content: InvoiceContent, entry) {
      const row = ownInvoice(companyId, id);
      if (row === null) return { ok: false, reason: "NOT_FOUND" };
      if (row.status !== "DRAFT") return { ok: false, reason: "NOT_DRAFT" };
      Object.assign(row, {
        clientId: content.clientId, currency: content.currency, exchangeRateScaled: content.exchangeRateScaled, issueDate: content.issueDate, dueDate: content.dueDate,
        subtotalMinor: content.subtotalMinor, taxRateBps: content.taxRateBps, taxMinor: content.taxMinor, totalMinor: content.totalMinor, notes: content.notes,
        items: toItems(row.id, content.items),
      });
      audit.push({ ...entry, entityId: id });
      return { ok: true, invoice: view(row) };
    },
    async markSent(companyId, id, change, entry) {
      const row = ownInvoice(companyId, id);
      if (row === null) return { ok: false, reason: "NOT_FOUND" };
      if (row.status !== "DRAFT") return { ok: false, reason: "NOT_DRAFT" };
      row.status = "SENT";
      row.sentAt = change.sentAt;
      row.exchangeRateScaled = change.exchangeRateScaled;
      audit.push({ ...entry, entityId: id });
      return { ok: true, invoice: view(row) };
    },
    async voidInvoice(companyId, id, at, entry) {
      const row = ownInvoice(companyId, id);
      if (row === null) return { ok: false, reason: "NOT_FOUND" };
      if (row.status !== "DRAFT" && row.status !== "SENT" && row.status !== "PARTIAL") return { ok: false, reason: "NOT_VOIDABLE" };
      if (activePaid(id) > 0n) return { ok: false, reason: "HAS_PAYMENTS" };
      row.status = "VOID";
      row.voidedAt = at;
      audit.push({ ...entry, entityId: id });
      return { ok: true, invoice: view(row) };
    },
    async orderIdsOnActiveInvoices(companyId, orderIds, excludeInvoiceId) {
      const taken = new Set<string>();
      for (const row of invoiceRows.values()) {
        if (row.companyId !== companyId || row.status === "VOID" || row.id === excludeInvoiceId) continue;
        for (const item of row.items) if (item.orderId !== null && orderIds.includes(item.orderId)) taken.add(item.orderId);
      }
      return [...taken];
    },
    async exchangeRateSnapshot(companyId, currency) {
      return currency === "UZS" ? RATE_SCALE : (rates.get(`${companyId}:${currency}`) ?? null);
    },
  };

  const payments: PaymentRepo = {
    async list(companyId, query) {
      const rows = [...paymentRows.values()]
        .filter(
          (row) =>
            row.companyId === companyId &&
            (query.invoiceId === null || row.invoiceId === query.invoiceId) &&
            (query.clientId === null || row.clientId === query.clientId) &&
            (query.from === null || row.paidAt.getTime() >= query.from.getTime()) &&
            (query.to === null || row.paidAt.getTime() <= query.to.getTime()) &&
            (query.includeVoided || row.voidedAt === null),
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
      return { items: rows.slice(query.offset, query.offset + query.limit).map((row) => ({ ...row })), total: rows.length };
    },
    async find(companyId, id) {
      const row = ownPayment(companyId, id);
      return row === null ? null : { ...row };
    },
    async record(companyId, invoiceId, input, entry) {
      const invoice = ownInvoice(companyId, invoiceId);
      if (invoice === null) return { ok: false, reason: "NOT_FOUND" };
      if (invoice.status !== "SENT" && invoice.status !== "PARTIAL" && invoice.status !== "PAID") return { ok: false, reason: "NOT_PAYABLE", status: invoice.status };
      const paid = activePaid(invoiceId);
      const remaining = invoice.totalMinor - paid;
      if (input.appliedMinor > remaining) return { ok: false, reason: "OVERPAYMENT", remainingMinor: remaining };
      const id = nextId("payment");
      const payment: PaymentRecord = {
        id, companyId, invoiceId, invoiceNumber: invoice.number, clientId: invoice.clientId, clientName: invoice.clientName, amountMinor: input.amountMinor,
        currency: input.currency, exchangeRateScaled: input.exchangeRateScaled, appliedMinor: input.appliedMinor, method: input.method, paidAt: input.paidAt,
        reference: input.reference, notes: input.notes, recordedById: input.recordedById, voidedAt: null, createdAt: dw.deps.now(),
      };
      paymentRows.set(id, payment);
      invoice.status = deriveInvoiceStatus(invoice.totalMinor, paid + input.appliedMinor);
      audit.push({ ...entry, entityId: id });
      return { ok: true, payment: { ...payment }, invoice: view(invoice) };
    },
    async voidPayment(companyId, id, change, entry) {
      const payment = ownPayment(companyId, id);
      if (payment === null) return { ok: false, reason: "NOT_FOUND" };
      if (payment.voidedAt !== null) return { ok: false, reason: "ALREADY_VOID" };
      const invoice = ownInvoice(companyId, payment.invoiceId);
      if (invoice === null) return { ok: false, reason: "NOT_FOUND" };
      const previousInvoiceStatus = invoice.status;
      payment.voidedAt = change.at;
      if (invoice.status !== "VOID") invoice.status = deriveInvoiceStatus(invoice.totalMinor, activePaid(invoice.id));
      audit.push({ ...entry, entityId: id });
      return { ok: true, payment: { ...payment }, invoice: view(invoice), previousInvoiceStatus };
    },
    async totals(companyId, query) {
      const rows = new Map<string, PaymentTotalsRow>();
      const rowFor = (clientId: string, clientName: string, currency: Currency): PaymentTotalsRow => {
        const key = `${clientId}|${currency}`;
        const found = rows.get(key) ?? { clientId, clientName, currency, receivedMinor: 0n, pendingMinor: 0n };
        rows.set(key, found);
        return found;
      };
      for (const payment of paymentRows.values()) {
        const invoice = invoiceRows.get(payment.invoiceId);
        if (payment.companyId !== companyId || payment.voidedAt !== null || invoice === undefined) continue;
        if (query.clientId !== null && payment.clientId !== query.clientId) continue;
        if (payment.paidAt.getTime() < query.from.getTime() || payment.paidAt.getTime() > query.to.getTime()) continue;
        rowFor(payment.clientId, payment.clientName, invoice.currency).receivedMinor += payment.appliedMinor;
      }
      for (const invoice of invoiceRows.values()) {
        if (invoice.companyId !== companyId || (invoice.status !== "SENT" && invoice.status !== "PARTIAL")) continue;
        if (query.clientId !== null && invoice.clientId !== query.clientId) continue;
        if (invoice.issueDate.getTime() < query.from.getTime() || invoice.issueDate.getTime() > query.to.getTime()) continue;
        rowFor(invoice.clientId, invoice.clientName, invoice.currency).pendingMinor += invoice.totalMinor - activePaid(invoice.id);
      }
      return [...rows.values()];
    },
  };

  const deps = {
    ...dw.deps,
    orders,
    invoices,
    payments,
    audit: {
      async write(entry: AuditEntry): Promise<void> {
        audit.push(entry);
      },
    },
    pdfParties: {
      async load(companyId: string, clientId: string) {
        const company = await dw.world.deps.companies.findById(companyId);
        const client = await dw.deps.clients.findById(companyId, clientId);
        if (company === null || client === null) return null;
        return {
          company: { name: company.name, legalName: `${company.name} MChJ`, tin: "123456789", address: "Amir Temur 1", city: "Toshkent", phone: "+998901234567", timezone: "Asia/Tashkent" },
          client: { name: client.name, legalName: null, tin: null, address: null, city: "Samarqand" },
        };
      },
    },
  } as unknown as FinanceDeps;

  const dispatch = async (request: Request): Promise<Response> => {
    const parts = new URL(request.url).pathname.split("/").filter(Boolean);
    const [, area, second, third] = parts;
    const verb = request.method.toUpperCase();
    if (area === "invoices") {
      if (second === undefined) return verb === "GET" ? handleListInvoices(request, deps) : handleCreateInvoice(request, deps);
      if (third === undefined) return verb === "PATCH" ? handleUpdateInvoice(request, deps, second) : handleGetInvoice(request, deps, second);
      if (third === "send") return handleSendInvoice(request, deps, second);
      if (third === "void") return handleVoidInvoice(request, deps, second);
      if (third === "pdf") return handleInvoicePdf(request, deps, second);
      if (third === "payments") return handleRecordPayment(request, deps, second);
    }
    if (area === "payments") {
      if (second === undefined) return handleListPayments(request, deps);
      if (second === "summary") return handlePaymentSummary(request, deps);
      if (third === undefined) return handleGetPayment(request, deps, second);
      if (third === "void") return handleVoidPayment(request, deps, second);
    }
    return jsonResponse({ error: { code: "NO_ROUTE" } }, 404);
  };

  const orderRow = (orderId: string): OrderRecord => {
    const found = orderRows.get(orderId);
    if (found === undefined) throw new Error(`unknown order ${orderId}`);
    return found;
  };

  return {
    dw,
    deps,
    audit,
    orderEvents,
    call: (method, path, options) => dispatch(jsonRequest(method, path, options)),
    raw(method, path, init) {
      const headers = new Headers({ origin: "http://localhost:3000" });
      if (init.cookie !== undefined) headers.set("cookie", init.cookie);
      if (init.contentType !== undefined) headers.set("content-type", init.contentType);
      return dispatch(new Request(`http://localhost:3000${path}`, init.body === undefined ? { method, headers } : { method, headers, body: init.body }));
    },
    async setup(name, phone) {
      const { companyId, ownerId, cookie } = await dw.makeCompany(name, phone);
      const client = dw.addClient(companyId, `${name} Client`);
      return { companyId, ownerId, cookie, clientId: client.id, clientName: client.name };
    },
    login: (setup, role, phone) => dw.login(setup.companyId, role, phone),
    addOrder(setup, status = "DELIVERED", overrides = {}) {
      const id = nextId("order");
      const record: OrderRecord = {
        id, companyId: setup.companyId, number: `2026-${String(seq).padStart(6, "0")}`, status, type: "LOCAL", clientId: setup.clientId, clientName: setup.clientName,
        cargoCategoryId: "cat_1", cargoDescription: "Yuk", weightKg: 1000, volumeM3: null, priceMinor: 500_000n, currency: "UZS",
        originCountry: "UZ", originCity: "Toshkent", originAddress: null, destinationCountry: "UZ", destinationCity: "Samarqand", destinationAddress: null,
        plannedPickupAt: new Date(Date.UTC(2026, 0, 10)), plannedDeliveryAt: new Date(Date.UTC(2026, 0, 12)), borderCrossing: null, customsNotes: null, cmrNumber: null, notes: null,
        vehicleId: null, vehiclePlate: null, driverId: null, driverName: null, categoryCode: "GENERAL", categoryName: "Umumiy", categoryNameRu: null, categoryNameEn: null,
        actualPickupAt: null, actualDeliveryAt: new Date(Date.UTC(2026, 0, 12)), cancelledAt: null, cancelReason: null, createdAt: new Date(Date.UTC(2026, 0, 9)),
        ...overrides,
      };
      orderRows.set(id, record);
      return { ...record };
    },
    addInvoice(setup, options = {}) {
      const id = nextId("invoice");
      const total = options.totalMinor ?? 1_000_000n;
      const orderIds = options.orderIds ?? [];
      const record: InvoiceRecord = {
        id, companyId: setup.companyId, number: `INV-2026-${String(seq).padStart(6, "0")}`, clientId: setup.clientId, clientName: setup.clientName,
        status: options.status ?? "SENT", currency: options.currency ?? "UZS", exchangeRateScaled: RATE_SCALE,
        issueDate: options.issueDate ?? new Date(Date.UTC(2026, 0, 10)), dueDate: options.dueDate === undefined ? new Date(Date.UTC(2026, 1, 10)) : options.dueDate,
        subtotalMinor: total, taxRateBps: 0, taxMinor: 0n, totalMinor: total, paidMinor: 0n, notes: null,
        sentAt: new Date(Date.UTC(2026, 0, 10)), voidedAt: null, createdAt: new Date(Date.UTC(2026, 0, 10)),
        items:
          orderIds.length === 0
            ? [{ id: `${id}_item0`, orderId: null, description: "Xizmat", quantity: 1, unitPriceMinor: total, totalMinor: total, sortOrder: 0 }]
            : orderIds.map((orderId, index) => ({
                id: `${id}_item${index}`, orderId, description: orderId, quantity: 1, unitPriceMinor: total / BigInt(orderIds.length),
                totalMinor: total / BigInt(orderIds.length), sortOrder: index,
              })),
      };
      invoiceRows.set(id, record);
      return view(record);
    },
    setRate(companyId, currency, rateScaled) {
      rates.set(`${companyId}:${currency}`, rateScaled);
    },
    orderStatus: (orderId) => orderRow(orderId).status,
    setOrderStatus(orderId, status) {
      orderRow(orderId).status = status;
    },
    invoice(id) {
      const row = invoiceRows.get(id);
      if (row === undefined) throw new Error(`unknown invoice ${id}`);
      return view(row);
    },
    payment(id) {
      const row = paymentRows.get(id);
      if (row === undefined) throw new Error(`unknown payment ${id}`);
      return { ...row };
    },
  };
}
