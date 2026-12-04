import type { InvoiceStatus, OrderStatus } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import { RATE_SCALE } from "@/lib/money";
import { ApiError } from "@/server/http";
import type { InvoiceRecord, InvoiceRepo, InvoicesActor } from "@/server/invoices/ports";
import { deriveInvoiceStatus } from "@/server/invoices/service";
import type { OrderRecord, OrderRepo } from "@/server/orders/ports";
import type { AuditEntry } from "@/server/ports";
import { createDomainWorld, type DomainWorld } from "../../../tests/helpers/domain";
import type { PaymentRecord, PaymentRepo, PaymentTotalsRow, PaymentsDeps } from "./ports";
import {
  getPayment,
  listPayments,
  paymentTotals,
  recordPayment,
  syncPaidOrders,
  syncUnpaidOrders,
  voidPayment,
  type RecordPaymentInput,
} from "./service";

interface Ctx {
  companyId: string;
  clientId: string;
  actor: InvoicesActor;
}

interface OrderEventRow {
  type: "STATUS_CHANGE";
  orderId: string;
  from: OrderStatus;
  to: OrderStatus;
  note: string | null;
}

interface AddInvoiceOptions {
  status?: InvoiceStatus;
  totalMinor?: bigint;
  currency?: InvoiceRecord["currency"];
  orderIds?: string[];
}

interface PaymentWorld {
  deps: PaymentsDeps;
  dw: DomainWorld;
  audit: AuditEntry[];
  orderEvents: OrderEventRow[];
  state: { failTransitionOnce: boolean; totalsRows: PaymentTotalsRow[] };
  company(name: string, phone: string): Promise<Ctx>;
  addOrder(ctx: Ctx, status: OrderStatus): OrderRecord;
  addInvoice(ctx: Ctx, options?: AddInvoiceOptions): InvoiceRecord;
  invoice(id: string): InvoiceRecord;
  orderStatus(orderId: string): OrderStatus;
  setOrderStatus(orderId: string, status: OrderStatus): void;
  payment(id: string): PaymentRecord;
}

const unused = (): never => {
  throw new Error("not used in payment tests");
};

function createPaymentWorld(): PaymentWorld {
  const dw = createDomainWorld();
  const audit: AuditEntry[] = [];
  const orderEvents: OrderEventRow[] = [];
  const state = { failTransitionOnce: false, totalsRows: [] as PaymentTotalsRow[] };
  const orderRows = new Map<string, OrderRecord>();
  const invoiceRows = new Map<string, InvoiceRecord>();
  const paymentRows = new Map<string, PaymentRecord>();
  let seq = 0;
  const nextId = (prefix: string): string => {
    seq += 1;
    return `${prefix}_p${seq}`;
  };

  const activePaid = (invoiceId: string): bigint =>
    [...paymentRows.values()]
      .filter((payment) => payment.invoiceId === invoiceId && payment.voidedAt === null)
      .reduce((sum, payment) => sum + payment.appliedMinor, 0n);
  const viewInvoice = (row: InvoiceRecord): InvoiceRecord => ({
    ...row,
    paidMinor: activePaid(row.id),
    items: row.items.map((item) => ({ ...item })),
  });
  const ownInvoice = (companyId: string, id: string): InvoiceRecord | null => {
    const row = invoiceRows.get(id);
    return row !== undefined && row.companyId === companyId ? row : null;
  };
  const ownPayment = (companyId: string, id: string): PaymentRecord | null => {
    const row = paymentRows.get(id);
    return row !== undefined && row.companyId === companyId ? row : null;
  };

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
      if (state.failTransitionOnce) {
        state.failTransitionOnce = false;
        return { ok: false, reason: "STALE" };
      }
      const row = orderRows.get(id);
      if (row === undefined || row.companyId !== companyId) return { ok: false, reason: "NOT_FOUND" };
      if (row.status !== change.from) return { ok: false, reason: "STALE" };
      row.status = change.to;
      if (change.to === "DELIVERED") row.actualDeliveryAt = change.at;
      orderEvents.push({ type: "STATUS_CHANGE", orderId: id, from: change.from, to: change.to, note: change.note ?? change.reason });
      return { ok: true, order: { ...row } };
    },
  };

  const invoices: InvoiceRepo = {
    list: unused,
    create: unused,
    updateDraft: unused,
    markSent: unused,
    voidInvoice: unused,
    orderIdsOnActiveInvoices: unused,
    exchangeRateSnapshot: unused,
    async find(companyId, id) {
      const row = ownInvoice(companyId, id);
      return row === null ? null : viewInvoice(row);
    },
  };

  const payments: PaymentRepo = {
    async list(companyId, query) {
      const rows = [...paymentRows.values()].filter(
        (row) =>
          row.companyId === companyId &&
          (query.invoiceId === null || row.invoiceId === query.invoiceId) &&
          (query.clientId === null || row.clientId === query.clientId) &&
          (query.includeVoided || row.voidedAt === null),
      );
      return { items: rows.slice(query.offset, query.offset + query.limit).map((row) => ({ ...row })), total: rows.length };
    },
    async find(companyId, id) {
      const row = ownPayment(companyId, id);
      return row === null ? null : { ...row };
    },
    async record(companyId, invoiceId, input, entry) {
      const invoice = ownInvoice(companyId, invoiceId);
      if (invoice === null) return { ok: false, reason: "NOT_FOUND" };
      if (invoice.status !== "SENT" && invoice.status !== "PARTIAL" && invoice.status !== "PAID") {
        return { ok: false, reason: "NOT_PAYABLE", status: invoice.status };
      }
      const paid = activePaid(invoiceId);
      const remaining = invoice.totalMinor - paid;
      if (input.appliedMinor > remaining) return { ok: false, reason: "OVERPAYMENT", remainingMinor: remaining };
      const id = nextId("payment");
      const payment: PaymentRecord = {
        id,
        companyId,
        invoiceId,
        invoiceNumber: invoice.number,
        clientId: invoice.clientId,
        clientName: invoice.clientName,
        amountMinor: input.amountMinor,
        currency: input.currency,
        exchangeRateScaled: input.exchangeRateScaled,
        appliedMinor: input.appliedMinor,
        method: input.method,
        paidAt: input.paidAt,
        reference: input.reference,
        notes: input.notes,
        recordedById: input.recordedById,
        voidedAt: null,
        createdAt: dw.deps.now(),
      };
      paymentRows.set(id, payment);
      invoice.status = deriveInvoiceStatus(invoice.totalMinor, paid + input.appliedMinor);
      audit.push({ ...entry, entityId: id });
      return { ok: true, payment: { ...payment }, invoice: viewInvoice(invoice) };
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
      return { ok: true, payment: { ...payment }, invoice: viewInvoice(invoice), previousInvoiceStatus };
    },
    async totals() {
      return state.totalsRows;
    },
  };

  // Only the parts of the order and invoice deps that the payment service touches are real.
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
  } as unknown as PaymentsDeps;

  const orderRow = (orderId: string): OrderRecord => {
    const found = orderRows.get(orderId);
    if (found === undefined) throw new Error(`unknown order ${orderId}`);
    return found;
  };

  return {
    deps,
    dw,
    audit,
    orderEvents,
    state,
    async company(name, phone) {
      const { companyId, ownerId } = await dw.makeCompany(name, phone);
      const client = dw.addClient(companyId, `${name} Client`);
      return { companyId, clientId: client.id, actor: { companyId, userId: ownerId, role: "OWNER", ip: null, userAgent: null } };
    },
    addOrder(ctx, status) {
      const id = nextId("order");
      const record: OrderRecord = {
        id,
        companyId: ctx.companyId,
        number: `2026-${String(seq).padStart(6, "0")}`,
        status,
        type: "LOCAL",
        clientId: ctx.clientId,
        clientName: "Client",
        cargoCategoryId: "cat_1",
        cargoDescription: "Yuk",
        weightKg: 1000,
        volumeM3: null,
        priceMinor: 500_000n,
        currency: "UZS",
        originCountry: "UZ",
        originCity: "Toshkent",
        originAddress: null,
        destinationCountry: "UZ",
        destinationCity: "Samarqand",
        destinationAddress: null,
        plannedPickupAt: new Date(Date.UTC(2026, 10, 20)),
        plannedDeliveryAt: new Date(Date.UTC(2026, 10, 22)),
        borderCrossing: null,
        customsNotes: null,
        cmrNumber: null,
        notes: null,
        vehicleId: null,
        vehiclePlate: null,
        driverId: null,
        driverName: null,
        categoryCode: "GENERAL",
        categoryName: "Umumiy",
        categoryNameRu: null,
        categoryNameEn: null,
        actualPickupAt: null,
        actualDeliveryAt: null,
        cancelledAt: null,
        cancelReason: null,
        createdAt: new Date(Date.UTC(2026, 10, 19)),
      };
      orderRows.set(id, record);
      return { ...record };
    },
    addInvoice(ctx, options = {}) {
      const id = nextId("invoice");
      const total = options.totalMinor ?? 1_000_000n;
      const orderIds = options.orderIds ?? [];
      const record: InvoiceRecord = {
        id,
        companyId: ctx.companyId,
        number: `INV-2026-${String(seq).padStart(6, "0")}`,
        clientId: ctx.clientId,
        clientName: "Client",
        status: options.status ?? "SENT",
        currency: options.currency ?? "UZS",
        exchangeRateScaled: RATE_SCALE,
        issueDate: new Date(Date.UTC(2026, 10, 25)),
        dueDate: new Date(Date.UTC(2026, 11, 25)),
        subtotalMinor: total,
        taxRateBps: 0,
        taxMinor: 0n,
        totalMinor: total,
        paidMinor: 0n,
        notes: null,
        sentAt: new Date(Date.UTC(2026, 10, 25)),
        voidedAt: null,
        createdAt: new Date(Date.UTC(2026, 10, 25)),
        items:
          orderIds.length === 0
            ? [{ id: `${id}_item0`, orderId: null, description: "Xizmat", quantity: 1, unitPriceMinor: total, totalMinor: total, sortOrder: 0 }]
            : orderIds.map((orderId, index) => ({
                id: `${id}_item${index}`,
                orderId,
                description: orderId,
                quantity: 1,
                unitPriceMinor: total / BigInt(orderIds.length),
                totalMinor: total / BigInt(orderIds.length),
                sortOrder: index,
              })),
      };
      invoiceRows.set(id, record);
      return viewInvoice(record);
    },
    invoice(id) {
      const row = invoiceRows.get(id);
      if (row === undefined) throw new Error(`unknown invoice ${id}`);
      return viewInvoice(row);
    },
    orderStatus(orderId) {
      return orderRow(orderId).status;
    },
        setOrderStatus(orderId, status) {
      const row = orderRows.get(orderId);
      if (row === undefined) throw new Error(`unknown order ${orderId}`);
      row.status = status;
    },
    payment(id) {
      const row = paymentRows.get(id);
      if (row === undefined) throw new Error(`unknown payment ${id}`);
      return { ...row };
    },
  };
}

async function expectApi(action: Promise<unknown>, status: number, code: string): Promise<void> {
  const error = await action.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ status, code });
}

describe("payment service", () => {
  let w: PaymentWorld;
  let a: Ctx;
  let b: Ctx;
  const now = (): Date => w.dw.world.deps.now();
  const pay = (amountMinor: bigint, overrides: Partial<RecordPaymentInput> = {}): RecordPaymentInput => ({
    amountMinor,
    currency: "UZS",
    method: "TRANSFER",
    paidAt: now(),
    reference: null,
    notes: null,
    ...overrides,
  });

  beforeEach(async () => {
    w = createPaymentWorld();
    a = await w.company("Alfa", "+998901000001");
    b = await w.company("Beta", "+998901000002");
  });

  describe("recordPayment", () => {
    it("moves the invoice SENT -> PARTIAL -> PAID and the order INVOICED -> PAID on the last payment", async () => {
      const order = w.addOrder(a, "INVOICED");
      const invoice = w.addInvoice(a, { totalMinor: 1_000_000n, orderIds: [order.id] });

      const first = await recordPayment(w.deps, a.actor, invoice.id, pay(400_000n, { reference: "  TR-1  " }));
      expect(first.invoice.status).toBe("PARTIAL");
      expect(first.invoice.paidMinor).toBe(400_000n);
      expect(first.payment).toMatchObject({ amountMinor: 400_000n, appliedMinor: 400_000n, exchangeRateScaled: RATE_SCALE, reference: "TR-1", recordedById: a.actor.userId, voidedAt: null });
      expect(w.orderStatus(order.id)).toBe("INVOICED");
      expect(w.orderEvents).toHaveLength(0);
      expect(w.audit[0]).toMatchObject({ action: "payment.record", entityType: "Payment", entityId: first.payment.id, companyId: a.companyId, actorId: a.actor.userId });

      const second = await recordPayment(w.deps, a.actor, invoice.id, pay(600_000n));
      expect(second.invoice.status).toBe("PAID");
      expect(second.invoice.paidMinor).toBe(1_000_000n);
      expect(w.orderStatus(order.id)).toBe("PAID");
      expect(w.orderEvents).toHaveLength(1);
      expect(w.orderEvents[0]).toMatchObject({ type: "STATUS_CHANGE", orderId: order.id, from: "INVOICED", to: "PAID" });
    });

    it("pays an invoice of free lines without touching any order", async () => {
      const invoice = w.addInvoice(a, { totalMinor: 300_000n });
      const result = await recordPayment(w.deps, a.actor, invoice.id, pay(300_000n));
      expect(result.invoice.status).toBe("PAID");
      expect(w.orderEvents).toHaveLength(0);
    });

    it("moves every order of a multi-order invoice to PAID", async () => {
      const one = w.addOrder(a, "INVOICED");
      const two = w.addOrder(a, "INVOICED");
      const invoice = w.addInvoice(a, { totalMinor: 1_000_000n, orderIds: [one.id, two.id] });
      await recordPayment(w.deps, a.actor, invoice.id, pay(1_000_000n));
      expect([w.orderStatus(one.id), w.orderStatus(two.id)]).toEqual(["PAID", "PAID"]);
      expect(w.orderEvents).toHaveLength(2);
    });

    it("completes a send that never synced: DELIVERED -> INVOICED -> PAID", async () => {
      const order = w.addOrder(a, "DELIVERED");
      const invoice = w.addInvoice(a, { totalMinor: 500_000n, orderIds: [order.id] });
      await recordPayment(w.deps, a.actor, invoice.id, pay(500_000n));
      expect(w.orderStatus(order.id)).toBe("PAID");
      expect(w.orderEvents.map((event) => `${event.from}>${event.to}`)).toEqual(["DELIVERED>INVOICED", "INVOICED>PAID"]);
    });

    it("rejects an overpayment and stores nothing", async () => {
      const invoice = w.addInvoice(a, { totalMinor: 1_000_000n });
      await expectApi(recordPayment(w.deps, a.actor, invoice.id, pay(1_000_001n)), 400, "OVERPAYMENT");
      expect(w.invoice(invoice.id)).toMatchObject({ status: "SENT", paidMinor: 0n });
      expect(w.audit).toHaveLength(0);

      await recordPayment(w.deps, a.actor, invoice.id, pay(700_000n));
      await expectApi(recordPayment(w.deps, a.actor, invoice.id, pay(300_001n)), 400, "OVERPAYMENT");
      expect(w.invoice(invoice.id).paidMinor).toBe(700_000n);
    });

    it("rejects any payment on a fully paid invoice as an overpayment", async () => {
      const invoice = w.addInvoice(a, { totalMinor: 100n });
      await recordPayment(w.deps, a.actor, invoice.id, pay(100n));
      await expectApi(recordPayment(w.deps, a.actor, invoice.id, pay(1n)), 400, "OVERPAYMENT");
    });

    it("rejects a payment in another currency", async () => {
      const invoice = w.addInvoice(a);
      await expectApi(recordPayment(w.deps, a.actor, invoice.id, pay(100n, { currency: "USD" })), 400, "CURRENCY_MISMATCH");
      expect(w.audit).toHaveLength(0);
    });

    it.each<InvoiceStatus>(["DRAFT", "VOID"])("rejects a payment on a %s invoice", async (status) => {
      const invoice = w.addInvoice(a, { status });
      await expectApi(recordPayment(w.deps, a.actor, invoice.id, pay(100n)), 409, "INVOICE_NOT_PAYABLE");
    });

    const cases: Array<[string, () => RecordPaymentInput]> = [
      ["zero amount", () => pay(0n)],
      ["negative amount", () => pay(-1n)],
      ["amount too large", () => pay(10n ** 15n + 1n)],
      ["invalid date", () => pay(100n, { paidAt: new Date(Number.NaN) })],
      ["date in the future", () => pay(100n, { paidAt: new Date(now().getTime() + 60_000) })],
      ["reference too long", () => pay(100n, { reference: "r".repeat(101) })],
      ["notes too long", () => pay(100n, { notes: "n".repeat(501) })],
    ];
    it.each(cases)("rejects %s", async (_name, build) => {
      const invoice = w.addInvoice(a, { totalMinor: 10n ** 15n + 10n });
      await expectApi(recordPayment(w.deps, a.actor, invoice.id, build()), 400, "VALIDATION_FAILED");
      expect(w.audit).toHaveLength(0);
    });

    it("can repair a payment whose order sync failed", async () => {
      const order = w.addOrder(a, "INVOICED");
      const invoice = w.addInvoice(a, { totalMinor: 500_000n, orderIds: [order.id] });

      w.state.failTransitionOnce = true;
      await expectApi(recordPayment(w.deps, a.actor, invoice.id, pay(500_000n)), 409, "STATUS_CONFLICT");
      expect(w.invoice(invoice.id).status).toBe("PAID");
      expect(w.orderStatus(order.id)).toBe("INVOICED");

      await syncPaidOrders(w.deps, a.actor, invoice.id);
      expect(w.orderStatus(order.id)).toBe("PAID");
      await syncPaidOrders(w.deps, a.actor, invoice.id);
      expect(w.orderEvents).toHaveLength(1);
    });

    it("only syncs the orders of a fully paid invoice", async () => {
      const invoice = w.addInvoice(a);
      await expectApi(syncPaidOrders(w.deps, a.actor, invoice.id), 409, "INVOICE_NOT_PAID");
    });
  });

  describe("voidPayment", () => {
    it("voids a partial payment and puts the invoice back to SENT", async () => {
      const invoice = w.addInvoice(a, { totalMinor: 1_000_000n });
      const { payment } = await recordPayment(w.deps, a.actor, invoice.id, pay(400_000n));

      const result = await voidPayment(w.deps, a.actor, payment.id, "  Xato summa  ");
      expect(result.payment.voidedAt).toEqual(now());
      expect(result.invoice).toMatchObject({ status: "SENT", paidMinor: 0n });
      expect(w.orderEvents).toHaveLength(0);
      expect(w.audit.at(-1)).toMatchObject({ action: "payment.void", entityType: "Payment", entityId: payment.id });
      expect(w.audit.at(-1)?.after).toMatchObject({ voided: true, reason: "Xato summa" });
    });

    it("keeps PARTIAL when another payment still stands", async () => {
      const invoice = w.addInvoice(a, { totalMinor: 1_000_000n });
      const first = await recordPayment(w.deps, a.actor, invoice.id, pay(300_000n));
      await recordPayment(w.deps, a.actor, invoice.id, pay(200_000n));
      const result = await voidPayment(w.deps, a.actor, first.payment.id, "Xato");
      expect(result.invoice).toMatchObject({ status: "PARTIAL", paidMinor: 200_000n });
    });

    it("takes a PAID invoice out of PAID and rolls its orders back to INVOICED", async () => {
      const order = w.addOrder(a, "INVOICED");
      const invoice = w.addInvoice(a, { totalMinor: 1_000_000n, orderIds: [order.id] });
      await recordPayment(w.deps, a.actor, invoice.id, pay(400_000n));
      const last = await recordPayment(w.deps, a.actor, invoice.id, pay(600_000n));
      expect(w.orderStatus(order.id)).toBe("PAID");

      const result = await voidPayment(w.deps, a.actor, last.payment.id, "Pul tushmadi");
      expect(result.invoice).toMatchObject({ status: "PARTIAL", paidMinor: 400_000n });
      expect(w.orderStatus(order.id)).toBe("INVOICED");
      expect(w.orderEvents).toHaveLength(2);
      expect(w.orderEvents[1]).toMatchObject({ type: "STATUS_CHANGE", orderId: order.id, from: "PAID", to: "INVOICED" });
      expect(w.orderEvents[1]?.note).toContain("Pul tushmadi");
      expect(w.audit.map((entry) => entry.action)).toEqual(["payment.record", "payment.record", "payment.void", "order.status_rollback"]);
      expect(w.audit.at(-1)).toMatchObject({ entityType: "Order", entityId: order.id });
    });

    it("frees the balance for a new payment", async () => {
      const invoice = w.addInvoice(a, { totalMinor: 100n });
      const { payment } = await recordPayment(w.deps, a.actor, invoice.id, pay(100n));
      await voidPayment(w.deps, a.actor, payment.id, "Xato");
      const again = await recordPayment(w.deps, a.actor, invoice.id, pay(100n));
      expect(again.invoice.status).toBe("PAID");
    });

        it("answers 409 and changes nothing when an order is not in the expected status", async () => {
      const order = w.addOrder(a, "INVOICED");
      const invoice = w.addInvoice(a, { totalMinor: 100n, orderIds: [order.id] });
      const { payment } = await recordPayment(w.deps, a.actor, invoice.id, pay(100n));
      expect(w.orderStatus(order.id)).toBe("PAID");
      w.setOrderStatus(order.id, "IN_TRANSIT");
      const events = w.orderEvents.length;
      const audits = w.audit.length;

      await expectApi(voidPayment(w.deps, a.actor, payment.id, "Xato"), 409, "ORDER_STATUS_MISMATCH");
      expect(w.payment(payment.id).voidedAt).toBeNull();
      expect(w.invoice(invoice.id).status).toBe("PAID");
      expect(w.orderEvents).toHaveLength(events);
      expect(w.audit).toHaveLength(audits);
    });

    it("refuses to void twice and needs a reason", async () => {
      const invoice = w.addInvoice(a);
      const { payment } = await recordPayment(w.deps, a.actor, invoice.id, pay(100n));
      await expectApi(voidPayment(w.deps, a.actor, payment.id, "   "), 400, "VALIDATION_FAILED");
      await voidPayment(w.deps, a.actor, payment.id, "Xato");
      await expectApi(voidPayment(w.deps, a.actor, payment.id, "Yana"), 409, "PAYMENT_ALREADY_VOID");
    });

    it("can repair a void whose order rollback failed", async () => {
      const order = w.addOrder(a, "INVOICED");
      const invoice = w.addInvoice(a, { totalMinor: 500_000n, orderIds: [order.id] });
      const { payment } = await recordPayment(w.deps, a.actor, invoice.id, pay(500_000n));
      expect(w.orderStatus(order.id)).toBe("PAID");

      w.state.failTransitionOnce = true;
      await expectApi(voidPayment(w.deps, a.actor, payment.id, "Xato"), 409, "ORDER_STATUS_MISMATCH");
      expect(w.invoice(invoice.id).status).toBe("SENT");
      expect(w.orderStatus(order.id)).toBe("PAID");

      await syncUnpaidOrders(w.deps, a.actor, invoice.id, "Xato");
      expect(w.orderStatus(order.id)).toBe("INVOICED");
      await syncUnpaidOrders(w.deps, a.actor, invoice.id, "Xato");
      expect(w.orderEvents).toHaveLength(2);
    });

    it("only rolls back orders of invoices that are no longer fully paid", async () => {
      const paid = w.addInvoice(a, { totalMinor: 100n });
      await recordPayment(w.deps, a.actor, paid.id, pay(100n));
      await expectApi(syncUnpaidOrders(w.deps, a.actor, paid.id, "Xato"), 409, "INVOICE_STILL_PAID");
      const draft = w.addInvoice(a, { status: "DRAFT" });
      await expectApi(syncUnpaidOrders(w.deps, a.actor, draft.id, "Xato"), 409, "INVOICE_NOT_ISSUED");
    });
  });

  describe("tenant isolation", () => {
    it("hides invoices and payments of another company", async () => {
      const invoice = w.addInvoice(a, { totalMinor: 1_000n });
      const { payment } = await recordPayment(w.deps, a.actor, invoice.id, pay(100n));

      await expectApi(recordPayment(w.deps, b.actor, invoice.id, pay(100n)), 404, "NOT_FOUND");
      await expectApi(getPayment(w.deps, b.companyId, payment.id), 404, "NOT_FOUND");
      await expectApi(voidPayment(w.deps, b.actor, payment.id, "Xato"), 404, "NOT_FOUND");
      await expectApi(syncPaidOrders(w.deps, b.actor, invoice.id), 404, "NOT_FOUND");
      await expectApi(syncUnpaidOrders(w.deps, b.actor, invoice.id, "Xato"), 404, "NOT_FOUND");
      expect(w.payment(payment.id).voidedAt).toBeNull();
      expect(w.invoice(invoice.id).paidMinor).toBe(100n);
    });

    it("lists only the caller's payments and hides voided ones by default", async () => {
      const mine = w.addInvoice(a, { totalMinor: 1_000n });
      const theirs = w.addInvoice(b, { totalMinor: 1_000n });
      const kept = await recordPayment(w.deps, a.actor, mine.id, pay(100n));
      const voided = await recordPayment(w.deps, a.actor, mine.id, pay(200n));
      await recordPayment(w.deps, b.actor, theirs.id, pay(300n));
      await voidPayment(w.deps, a.actor, voided.payment.id, "Xato");

      const base = { invoiceId: null, clientId: null, from: null, to: null, includeVoided: false, limit: 50, offset: 0 };
      const visible = await listPayments(w.deps, a.companyId, base);
      expect(visible.items.map((payment) => payment.id)).toEqual([kept.payment.id]);
      const all = await listPayments(w.deps, a.companyId, { ...base, includeVoided: true });
      expect(all.total).toBe(2);
      expect(all.items.every((payment) => payment.companyId === a.companyId)).toBe(true);
    });
  });

  describe("paymentTotals", () => {
    const row = (clientId: string, clientName: string, currency: "UZS" | "USD", receivedMinor: bigint, pendingMinor: bigint): PaymentTotalsRow => ({
      clientId,
      clientName,
      currency,
      receivedMinor,
      pendingMinor,
    });
    const period = { from: new Date(Date.UTC(2026, 10, 1)), to: new Date(Date.UTC(2026, 10, 30)), clientId: null };

    it("keeps one block per currency and never adds currencies together", async () => {
      w.state.totalsRows = [
        row("c2", "Beta Client", "UZS", 300n, 50n),
        row("c1", "Alfa Client", "USD", 10n, 5n),
        row("c1", "Alfa Client", "UZS", 100n, 20n),
      ];
      const totals = await paymentTotals(w.deps, a.companyId, period);

      expect(totals.rows.map((item) => `${item.clientName}:${item.currency}`)).toEqual(["Alfa Client:USD", "Alfa Client:UZS", "Beta Client:UZS"]);
      expect(totals.byCurrency).toEqual([
        { currency: "USD", receivedMinor: 10n, pendingMinor: 5n },
        { currency: "UZS", receivedMinor: 400n, pendingMinor: 70n },
      ]);
    });

    it("returns empty blocks for an empty period", async () => {
      w.state.totalsRows = [];
      expect(await paymentTotals(w.deps, a.companyId, period)).toEqual({ rows: [], byCurrency: [] });
    });

    it("rejects a period that ends before it starts or has an invalid date", async () => {
      await expectApi(paymentTotals(w.deps, a.companyId, { ...period, from: period.to, to: period.from }), 400, "VALIDATION_FAILED");
      await expectApi(paymentTotals(w.deps, a.companyId, { ...period, from: new Date(Number.NaN) }), 400, "VALIDATION_FAILED");
    });
  });
});