import type { Currency, InvoiceStatus, OrderStatus } from "@prisma/client";
import { beforeEach, describe, expect, it } from "vitest";
import { RATE_SCALE } from "@/lib/money";
import { ApiError } from "@/server/http";
import { handleChangeStatus } from "@/server/orders/handlers";
import type { OrderRecord, OrderRepo, OrdersActor } from "@/server/orders/ports";
import { changeStatus } from "@/server/orders/service";
import type { AuditEntry } from "@/server/ports";
import { createDomainWorld, type DomainWorld } from "../../../tests/helpers/domain";
import { bodyOf, jsonRequest } from "../../../tests/helpers/memory";
import { isAllowedRollback, rollbackOrderStatus } from "./order-rollback";
import type {
  InvoiceContent,
  InvoiceFields,
  InvoiceItemRecord,
  InvoiceRecord,
  InvoiceRepo,
  InvoiceSummary,
  InvoicesActor,
  InvoicesDeps,
  NewInvoiceItem,
} from "./ports";
import {
  createInvoice,
  deriveInvoiceStatus,
  getInvoice,
  isOverdue,
  listInvoices,
  sendInvoice,
  syncInvoicedOrders,
  syncVoidedOrders,
  updateInvoice,
  voidInvoice,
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
  reason: string | null;
  at: Date;
}

interface InvoiceWorld {
  deps: InvoicesDeps;
  dw: DomainWorld;
  audit: AuditEntry[];
  orderEvents: OrderEventRow[];
  state: { failTransitionOnce: boolean };
  company(name: string, phone: string): Promise<Ctx>;
  addOrder(ctx: Ctx, overrides?: Partial<OrderRecord>): OrderRecord;
  order(orderId: string): OrderRecord;
  orderStatus(orderId: string): OrderStatus;
  setOrderStatus(orderId: string, status: OrderStatus): void;
  setRate(companyId: string, currency: Currency, rateScaled: bigint): void;
  setPaid(invoiceId: string, amountMinor: bigint): void;
}

const unused = (): never => {
  throw new Error("not used in invoice tests");
};

function createInvoiceWorld(): InvoiceWorld {
  const dw = createDomainWorld();
  const audit: AuditEntry[] = [];
  const orderEvents: OrderEventRow[] = [];
  const state = { failTransitionOnce: false };
  const orderRows = new Map<string, OrderRecord>();
  const invoiceRows = new Map<string, InvoiceRecord>();
  const paid = new Map<string, bigint>();
  const rates = new Map<string, bigint>();
  const counters = new Map<string, number>();
  let seq = 0;
  const nextId = (prefix: string): string => {
    seq += 1;
    return `${prefix}_i${seq}`;
  };

  // Mirrors the real transition(): compare-and-set, stamps actualDeliveryAt from change.at when the
  // target is DELIVERED, and writes exactly one STATUS_CHANGE event (note ?? reason) per call.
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
      orderEvents.push({
        type: "STATUS_CHANGE",
        orderId: id,
        from: change.from,
        to: change.to,
        note: change.note ?? change.reason,
        reason: change.reason,
        at: change.at,
      });
      return { ok: true, order: { ...row } };
    },
  };

  const view = (row: InvoiceRecord): InvoiceRecord => ({
    ...row,
    paidMinor: paid.get(row.id) ?? 0n,
    items: row.items.map((item) => ({ ...item })),
  });
  const own = (companyId: string, id: string): InvoiceRecord | null => {
    const row = invoiceRows.get(id);
    return row !== undefined && row.companyId === companyId ? row : null;
  };
  const toItems = (invoiceId: string, items: readonly NewInvoiceItem[]): InvoiceItemRecord[] =>
    items.map((item, index) => ({ ...item, id: `${invoiceId}_item${index}` }));
  const applyContent = (row: InvoiceRecord, content: InvoiceContent): void => {
    row.clientId = content.clientId;
    row.currency = content.currency;
    row.exchangeRateScaled = content.exchangeRateScaled;
    row.issueDate = content.issueDate;
    row.dueDate = content.dueDate;
    row.subtotalMinor = content.subtotalMinor;
    row.taxRateBps = content.taxRateBps;
    row.taxMinor = content.taxMinor;
    row.totalMinor = content.totalMinor;
    row.notes = content.notes;
    row.items = toItems(row.id, content.items);
  };

  const invoices: InvoiceRepo = {
    async list(companyId, query) {
      const rows = [...invoiceRows.values()]
        .filter(
          (row) =>
            row.companyId === companyId &&
            (query.status === null || row.status === query.status) &&
            (query.clientId === null || row.clientId === query.clientId) &&
            (query.q === null || row.number.toLowerCase().includes(query.q.toLowerCase())),
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
      const items: InvoiceSummary[] = rows
        .slice(query.offset, query.offset + query.limit)
        .map((row) => {
          const { items: _items, ...summary } = view(row);
          return summary;
        });
      return { items, total: rows.length };
    },
    async find(companyId, id) {
      const row = own(companyId, id);
      return row === null ? null : view(row);
    },
    async create(companyId, content, year, entry) {
      const sequence = (counters.get(companyId) ?? 0) + 1;
      counters.set(companyId, sequence);
      const id = nextId("invoice");
      const client = await dw.deps.clients.findById(companyId, content.clientId);
      const record: InvoiceRecord = {
        id,
        companyId,
        number: `INV-${year}-${String(sequence).padStart(6, "0")}`,
        clientId: content.clientId,
        clientName: client === null ? "" : client.name,
        status: "DRAFT",
        currency: content.currency,
        exchangeRateScaled: content.exchangeRateScaled,
        issueDate: content.issueDate,
        dueDate: content.dueDate,
        subtotalMinor: content.subtotalMinor,
        taxRateBps: content.taxRateBps,
        taxMinor: content.taxMinor,
        totalMinor: content.totalMinor,
        paidMinor: 0n,
        notes: content.notes,
        sentAt: null,
        voidedAt: null,
        createdAt: dw.deps.now(),
        items: toItems(id, content.items),
      };
      invoiceRows.set(id, record);
      audit.push({ ...entry, entityId: id });
      return view(record);
    },
    async updateDraft(companyId, id, content, entry) {
      const row = own(companyId, id);
      if (row === null) return { ok: false, reason: "NOT_FOUND" };
      if (row.status !== "DRAFT") return { ok: false, reason: "NOT_DRAFT" };
      applyContent(row, content);
      audit.push({ ...entry, entityId: id });
      return { ok: true, invoice: view(row) };
    },
    async markSent(companyId, id, change, entry) {
      const row = own(companyId, id);
      if (row === null) return { ok: false, reason: "NOT_FOUND" };
      if (row.status !== "DRAFT") return { ok: false, reason: "NOT_DRAFT" };
      row.status = "SENT";
      row.sentAt = change.sentAt;
      row.exchangeRateScaled = change.exchangeRateScaled;
      audit.push({ ...entry, entityId: id });
      return { ok: true, invoice: view(row) };
    },
    async voidInvoice(companyId, id, at, entry) {
      const row = own(companyId, id);
      if (row === null) return { ok: false, reason: "NOT_FOUND" };
      if (row.status !== "DRAFT" && row.status !== "SENT" && row.status !== "PARTIAL") return { ok: false, reason: "NOT_VOIDABLE" };
      if ((paid.get(id) ?? 0n) > 0n) return { ok: false, reason: "HAS_PAYMENTS" };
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
      if (currency === "UZS") return RATE_SCALE;
      return rates.get(`${companyId}:${currency}`) ?? null;
    },
  };

  // Only the parts of the order and domain deps that the invoice service touches are real.
  const deps = {
    ...dw.deps,
    orders,
    invoices,
    audit: {
      async write(entry: AuditEntry): Promise<void> {
        audit.push(entry);
      },
    },
  } as unknown as InvoicesDeps;

  const row = (orderId: string): OrderRecord => {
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
    addOrder(ctx, overrides = {}) {
      seq += 1;
      const record: OrderRecord = {
        id: `order_i${seq}`,
        companyId: ctx.companyId,
        number: `2026-${String(seq).padStart(6, "0")}`,
        status: "DELIVERED",
        type: "LOCAL",
        clientId: ctx.clientId,
        clientName: "Client",
        cargoCategoryId: "cat_1",
        cargoDescription: "Yuk",
        weightKg: 1000,
        volumeM3: null,
        priceMinor: 2_000_000n,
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
        ...overrides,
      };
      orderRows.set(record.id, record);
      return { ...record };
    },
    order(orderId) {
      return { ...row(orderId) };
    },
    orderStatus(orderId) {
      return row(orderId).status;
    },
    setOrderStatus(orderId, status) {
      row(orderId).status = status;
    },
    setRate(companyId, currency, rateScaled) {
      rates.set(`${companyId}:${currency}`, rateScaled);
    },
    setPaid(invoiceId, amountMinor) {
      paid.set(invoiceId, amountMinor);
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

const fields = (ctx: Ctx, overrides: Partial<InvoiceFields> = {}): InvoiceFields => ({
  clientId: ctx.clientId,
  currency: "UZS",
  issueDate: new Date(Date.UTC(2026, 10, 25)),
  dueDate: new Date(Date.UTC(2026, 11, 25)),
  taxRateBps: 0,
  notes: null,
  items: [{ kind: "line", description: "Xizmat", quantity: 1, unitPriceMinor: 1_000_000n }],
  ...overrides,
});

const ALL_STATUSES: readonly OrderStatus[] = ["NEW", "ASSIGNED", "LOADING", "IN_TRANSIT", "DELIVERED", "INVOICED", "PAID", "CANCELLED"];

describe("invoice service", () => {
  let w: InvoiceWorld;
  let a: Ctx;
  let b: Ctx;

  beforeEach(async () => {
    w = createInvoiceWorld();
    a = await w.company("Alfa", "+998901000001");
    b = await w.company("Beta", "+998901000002");
  });

  describe("createInvoice", () => {
    it("prices a draft from a delivered order and writes an audit row", async () => {
      const order = w.addOrder(a, { priceMinor: 5_000_000n });
      const invoice = await createInvoice(w.deps, a.actor, fields(a, { taxRateBps: 1200, items: [{ kind: "order", orderId: order.id }] }));

      expect(invoice.number).toBe("INV-2026-000001");
      expect(invoice.status).toBe("DRAFT");
      expect(invoice.subtotalMinor).toBe(5_000_000n);
      expect(invoice.taxMinor).toBe(600_000n);
      expect(invoice.totalMinor).toBe(5_600_000n);
      expect(invoice.paidMinor).toBe(0n);
      expect(invoice.items[0]).toMatchObject({ orderId: order.id, quantity: 1, unitPriceMinor: 5_000_000n, totalMinor: 5_000_000n });
      expect(w.audit).toHaveLength(1);
      expect(w.audit[0]).toMatchObject({ action: "invoice.create", entityType: "Invoice", entityId: invoice.id, companyId: a.companyId, actorId: a.actor.userId });
      expect(w.orderStatus(order.id)).toBe("DELIVERED");
    });

    it("numbers invoices per company", async () => {
      const first = await createInvoice(w.deps, a.actor, fields(a));
      const second = await createInvoice(w.deps, a.actor, fields(a));
      const other = await createInvoice(w.deps, b.actor, fields(b));
      expect([first.number, second.number, other.number]).toEqual(["INV-2026-000001", "INV-2026-000002", "INV-2026-000001"]);
    });

    it("multiplies quantity and rounds tax half up", async () => {
      const invoice = await createInvoice(
        w.deps,
        a.actor,
        fields(a, { taxRateBps: 1000, items: [{ kind: "line", description: "Yuklash", quantity: 1, unitPriceMinor: 125n }] }),
      );
      expect(invoice.taxMinor).toBe(13n);
      expect(invoice.totalMinor).toBe(138n);

      const multi = await createInvoice(
        w.deps,
        a.actor,
        fields(a, { items: [{ kind: "line", description: "Soat", quantity: 3, unitPriceMinor: 1_000n }] }),
      );
      expect(multi.items[0]?.totalMinor).toBe(3_000n);
      expect(multi.subtotalMinor).toBe(3_000n);
    });

    it("mixes an order and a free line in one invoice", async () => {
      const order = w.addOrder(a, { priceMinor: 1_000_000n });
      const invoice = await createInvoice(
        w.deps,
        a.actor,
        fields(a, {
          items: [
            { kind: "order", orderId: order.id },
            { kind: "line", description: "Kutish", quantity: 2, unitPriceMinor: 50_000n },
          ],
        }),
      );
      expect(invoice.subtotalMinor).toBe(1_100_000n);
      expect(invoice.items.map((item) => item.sortOrder)).toEqual([0, 1]);
    });

    it("rejects orders that are not delivered", async () => {
      const order = w.addOrder(a, { status: "IN_TRANSIT" });
      await expectApi(createInvoice(w.deps, a.actor, fields(a, { items: [{ kind: "order", orderId: order.id }] })), 409, "ORDER_NOT_DELIVERED");
    });

    it("rejects an order of another client of the same company", async () => {
      const otherClient = w.dw.addClient(a.companyId, "Boshqa mijoz");
      const order = w.addOrder(a, { clientId: otherClient.id });
      await expectApi(createInvoice(w.deps, a.actor, fields(a, { items: [{ kind: "order", orderId: order.id }] })), 400, "ORDER_CLIENT_MISMATCH");
    });

    it("rejects an order in another currency", async () => {
      const order = w.addOrder(a, { currency: "USD" });
      await expectApi(createInvoice(w.deps, a.actor, fields(a, { items: [{ kind: "order", orderId: order.id }] })), 400, "CURRENCY_MISMATCH");
    });

    it("rejects an order of another company as not found", async () => {
      const foreign = w.addOrder(b);
      await expectApi(createInvoice(w.deps, a.actor, fields(a, { items: [{ kind: "order", orderId: foreign.id }] })), 404, "ORDER_NOT_FOUND");
    });

    it("rejects a client of another company, an unknown client and an inactive client", async () => {
      await expectApi(createInvoice(w.deps, a.actor, fields(a, { clientId: b.clientId })), 404, "CLIENT_NOT_FOUND");
      await expectApi(createInvoice(w.deps, a.actor, fields(a, { clientId: "nope" })), 404, "CLIENT_NOT_FOUND");
      const inactive = w.dw.addClient(a.companyId, "Passiv", { isActive: false });
      await expectApi(createInvoice(w.deps, a.actor, fields(a, { clientId: inactive.id })), 400, "CLIENT_INACTIVE");
    });

    it("keeps an order off a second invoice until the first one is void", async () => {
      const order = w.addOrder(a);
      const items = [{ kind: "order", orderId: order.id }] as const;
      const first = await createInvoice(w.deps, a.actor, fields(a, { items: [...items] }));
      await expectApi(createInvoice(w.deps, a.actor, fields(a, { items: [...items] })), 409, "ORDER_ALREADY_INVOICED");
      await voidInvoice(w.deps, a.actor, first.id, "Xato");
      const again = await createInvoice(w.deps, a.actor, fields(a, { items: [...items] }));
      expect(again.status).toBe("DRAFT");
    });

    it("rejects the same order twice in one invoice", async () => {
      const order = w.addOrder(a);
      await expectApi(
        createInvoice(w.deps, a.actor, fields(a, { items: [{ kind: "order", orderId: order.id }, { kind: "order", orderId: order.id }] })),
        400,
        "VALIDATION_FAILED",
      );
    });

    it("snapshots the exchange rate and requires one for foreign currencies", async () => {
      const usdLine = [{ kind: "line", description: "Freight", quantity: 1, unitPriceMinor: 100_000n }] as const;
      const base = await createInvoice(w.deps, a.actor, fields(a));
      expect(base.exchangeRateScaled).toBe(RATE_SCALE);

      await expectApi(createInvoice(w.deps, a.actor, fields(a, { currency: "USD", items: [...usdLine] })), 409, "EXCHANGE_RATE_MISSING");
      w.setRate(a.companyId, "USD", 12_650_500_000n);
      const usd = await createInvoice(w.deps, a.actor, fields(a, { currency: "USD", items: [...usdLine] }));
      expect(usd.exchangeRateScaled).toBe(12_650_500_000n);
      await expectApi(createInvoice(w.deps, b.actor, fields(b, { currency: "USD", items: [...usdLine] })), 409, "EXCHANGE_RATE_MISSING");
    });

    const line = (overrides: Partial<Extract<InvoiceFields["items"][number], { kind: "line" }>>): InvoiceFields["items"] => [
      { kind: "line", description: "Xizmat", quantity: 1, unitPriceMinor: 1_000n, ...overrides },
    ];
    const cases: Array<[string, (ctx: Ctx) => InvoiceFields]> = [
      ["no items", (ctx) => fields(ctx, { items: [] })],
      ["101 items", (ctx) => fields(ctx, { items: Array.from({ length: 101 }, () => ({ kind: "line" as const, description: "x", quantity: 1, unitPriceMinor: 1n })) })],
      ["zero quantity", (ctx) => fields(ctx, { items: line({ quantity: 0 }) })],
      ["fractional quantity", (ctx) => fields(ctx, { items: line({ quantity: 1.5 }) })],
      ["zero price", (ctx) => fields(ctx, { items: line({ unitPriceMinor: 0n }) })],
      ["negative price", (ctx) => fields(ctx, { items: line({ unitPriceMinor: -5n }) })],
      ["blank description", (ctx) => fields(ctx, { items: line({ description: "   " }) })],
      ["tax above 100%", (ctx) => fields(ctx, { taxRateBps: 10_001 })],
      ["fractional tax", (ctx) => fields(ctx, { taxRateBps: 1.5 })],
      ["due before issue", (ctx) => fields(ctx, { dueDate: new Date(Date.UTC(2026, 10, 1)) })],
      ["notes too long", (ctx) => fields(ctx, { notes: "n".repeat(1001) })],
      ["amount too large", (ctx) => fields(ctx, { items: line({ unitPriceMinor: 10n ** 15n + 1n }) })],
    ];
    it.each(cases)("rejects %s", async (_name, build) => {
      await expectApi(createInvoice(w.deps, a.actor, build(a)), 400, "VALIDATION_FAILED");
    });
  });

  describe("updateInvoice", () => {
    it("recalculates a draft and writes before and after", async () => {
      const draft = await createInvoice(w.deps, a.actor, fields(a));
      const updated = await updateInvoice(w.deps, a.actor, draft.id, {
        taxRateBps: 1200,
        items: [{ kind: "line", description: "Yangi", quantity: 2, unitPriceMinor: 500_000n }],
      });
      expect(updated.subtotalMinor).toBe(1_000_000n);
      expect(updated.taxMinor).toBe(120_000n);
      expect(updated.totalMinor).toBe(1_120_000n);
      expect(updated.items).toHaveLength(1);
      const entry = w.audit.at(-1);
      expect(entry).toMatchObject({ action: "invoice.update", entityId: draft.id });
      expect(entry?.before).toBeDefined();
      expect(entry?.after).toBeDefined();
    });

    it("keeps the existing items when only other fields change", async () => {
      const order = w.addOrder(a, { priceMinor: 700_000n });
      const draft = await createInvoice(w.deps, a.actor, fields(a, { items: [{ kind: "order", orderId: order.id }] }));
      const updated = await updateInvoice(w.deps, a.actor, draft.id, { taxRateBps: 1000, notes: "  Izoh  " });
      expect(updated.items).toHaveLength(1);
      expect(updated.items[0]?.orderId).toBe(order.id);
      expect(updated.totalMinor).toBe(770_000n);
      expect(updated.notes).toBe("Izoh");
    });

    it("re-checks existing orders when the client changes", async () => {
      const order = w.addOrder(a);
      const draft = await createInvoice(w.deps, a.actor, fields(a, { items: [{ kind: "order", orderId: order.id }] }));
      const other = w.dw.addClient(a.companyId, "Boshqa");
      await expectApi(updateInvoice(w.deps, a.actor, draft.id, { clientId: other.id }), 400, "ORDER_CLIENT_MISMATCH");
    });

    it("locks everything but drafts", async () => {
      const draft = await createInvoice(w.deps, a.actor, fields(a));
      await sendInvoice(w.deps, a.actor, draft.id);
      await expectApi(updateInvoice(w.deps, a.actor, draft.id, { notes: "x" }), 409, "INVOICE_LOCKED");
    });
  });

  describe("sendInvoice", () => {
    it("sends the invoice and moves its orders to INVOICED", async () => {
      const order = w.addOrder(a);
      const draft = await createInvoice(w.deps, a.actor, fields(a, { items: [{ kind: "order", orderId: order.id }] }));
      const sent = await sendInvoice(w.deps, a.actor, draft.id);

      expect(sent.status).toBe("SENT");
      expect(sent.sentAt).toEqual(w.dw.world.deps.now());
      expect(w.orderStatus(order.id)).toBe("INVOICED");
      expect(w.orderEvents).toHaveLength(1);
      expect(w.orderEvents[0]).toMatchObject({ type: "STATUS_CHANGE", orderId: order.id, from: "DELIVERED", to: "INVOICED" });
      expect(w.audit.map((entry) => entry.action)).toEqual(["invoice.create", "invoice.send"]);
      expect(w.audit.at(-1)).toMatchObject({ entityId: draft.id });
    });

    it("sends only once", async () => {
      const draft = await createInvoice(w.deps, a.actor, fields(a));
      await sendInvoice(w.deps, a.actor, draft.id);
      await expectApi(sendInvoice(w.deps, a.actor, draft.id), 409, "INVOICE_NOT_DRAFT");
    });

    it("stays a draft when an order is no longer delivered", async () => {
      const order = w.addOrder(a);
      const draft = await createInvoice(w.deps, a.actor, fields(a, { items: [{ kind: "order", orderId: order.id }] }));
      w.setOrderStatus(order.id, "IN_TRANSIT");
      await expectApi(sendInvoice(w.deps, a.actor, draft.id), 409, "ORDER_NOT_DELIVERED");
      expect((await getInvoice(w.deps, a.companyId, draft.id)).status).toBe("DRAFT");
    });

    it("refreshes the exchange rate snapshot at send time", async () => {
      w.setRate(a.companyId, "USD", 12_000_000_000n);
      const draft = await createInvoice(
        w.deps,
        a.actor,
        fields(a, { currency: "USD", items: [{ kind: "line", description: "Freight", quantity: 1, unitPriceMinor: 100_000n }] }),
      );
      expect(draft.exchangeRateScaled).toBe(12_000_000_000n);
      w.setRate(a.companyId, "USD", 12_700_000_000n);
      const sent = await sendInvoice(w.deps, a.actor, draft.id);
      expect(sent.exchangeRateScaled).toBe(12_700_000_000n);
    });

    it("can repair a send whose order sync failed", async () => {
      const order = w.addOrder(a);
      const draft = await createInvoice(w.deps, a.actor, fields(a, { items: [{ kind: "order", orderId: order.id }] }));

      w.state.failTransitionOnce = true;
      await expectApi(sendInvoice(w.deps, a.actor, draft.id), 409, "STATUS_CONFLICT");
      expect((await getInvoice(w.deps, a.companyId, draft.id)).status).toBe("SENT");
      expect(w.orderStatus(order.id)).toBe("DELIVERED");

      await syncInvoicedOrders(w.deps, a.actor, draft.id);
      expect(w.orderStatus(order.id)).toBe("INVOICED");
      await syncInvoicedOrders(w.deps, a.actor, draft.id);
      expect(w.orderEvents).toHaveLength(1);
    });

    it("does not sync orders of a draft or a void invoice", async () => {
      const draft = await createInvoice(w.deps, a.actor, fields(a));
      await expectApi(syncInvoicedOrders(w.deps, a.actor, draft.id), 409, "INVOICE_NOT_ISSUED");
      await voidInvoice(w.deps, a.actor, draft.id, "Xato");
      await expectApi(syncInvoicedOrders(w.deps, a.actor, draft.id), 409, "INVOICE_NOT_ISSUED");
    });
  });

  describe("voidInvoice", () => {
    it("voids a draft and leaves its order delivered", async () => {
      const order = w.addOrder(a);
      const draft = await createInvoice(w.deps, a.actor, fields(a, { items: [{ kind: "order", orderId: order.id }] }));
      const voided = await voidInvoice(w.deps, a.actor, draft.id, "  Xato kiritilgan  ");
      expect(voided.status).toBe("VOID");
      expect(voided.voidedAt).toEqual(w.dw.world.deps.now());
      expect(w.orderStatus(order.id)).toBe("DELIVERED");
      expect(w.orderEvents).toHaveLength(0);
      expect(w.audit.at(-1)).toMatchObject({ action: "invoice.void", entityId: draft.id });
      expect(w.audit.at(-1)?.after).toMatchObject({ status: "VOID", reason: "Xato kiritilgan" });
    });

    it("voids a sent invoice, rolls its orders back to DELIVERED and frees them", async () => {
      const deliveredAt = new Date(Date.UTC(2026, 10, 22, 9, 0));
      const order = w.addOrder(a, { actualDeliveryAt: deliveredAt });
      const draft = await createInvoice(w.deps, a.actor, fields(a, { items: [{ kind: "order", orderId: order.id }] }));
      await sendInvoice(w.deps, a.actor, draft.id);
      expect(w.orderStatus(order.id)).toBe("INVOICED");

      const voided = await voidInvoice(w.deps, a.actor, draft.id, "Bekor");
      expect(voided.status).toBe("VOID");
      expect(w.orderStatus(order.id)).toBe("DELIVERED");
      expect(w.order(order.id).actualDeliveryAt).toEqual(deliveredAt);
      expect(w.orderEvents).toHaveLength(2);
      expect(w.orderEvents[1]).toMatchObject({ type: "STATUS_CHANGE", orderId: order.id, from: "INVOICED", to: "DELIVERED", at: deliveredAt });
      expect(w.orderEvents[1]?.note).toContain("Bekor");
      expect(w.audit.map((entry) => entry.action)).toEqual(["invoice.create", "invoice.send", "invoice.void", "order.status_rollback"]);
      expect(w.audit.at(-1)).toMatchObject({ entityType: "Order", entityId: order.id });

      const again = await createInvoice(w.deps, a.actor, fields(a, { items: [{ kind: "order", orderId: order.id }] }));
      expect(again.status).toBe("DRAFT");
    });

    it("voids a sent invoice that has no order items", async () => {
      const draft = await createInvoice(w.deps, a.actor, fields(a));
      await sendInvoice(w.deps, a.actor, draft.id);
      expect((await voidInvoice(w.deps, a.actor, draft.id, "Bekor")).status).toBe("VOID");
      expect(w.orderEvents).toHaveLength(0);
    });

    it("voids when the order sync of the send never finished and the order is still DELIVERED", async () => {
      const order = w.addOrder(a);
      const draft = await createInvoice(w.deps, a.actor, fields(a, { items: [{ kind: "order", orderId: order.id }] }));
      w.state.failTransitionOnce = true;
      await expectApi(sendInvoice(w.deps, a.actor, draft.id), 409, "STATUS_CONFLICT");

      expect((await voidInvoice(w.deps, a.actor, draft.id, "Bekor")).status).toBe("VOID");
      expect(w.orderStatus(order.id)).toBe("DELIVERED");
      expect(w.orderEvents).toHaveLength(0);
    });

    it("answers 409 when an order is not in the expected status", async () => {
      const order = w.addOrder(a);
      const draft = await createInvoice(w.deps, a.actor, fields(a, { items: [{ kind: "order", orderId: order.id }] }));
      await sendInvoice(w.deps, a.actor, draft.id);
      w.setOrderStatus(order.id, "IN_TRANSIT");

      await expectApi(voidInvoice(w.deps, a.actor, draft.id, "Bekor"), 409, "ORDER_STATUS_MISMATCH");
      expect((await getInvoice(w.deps, a.companyId, draft.id)).status).toBe("SENT");
      expect(w.orderEvents).toHaveLength(1);
    });

    it("can repair a void whose order rollback failed", async () => {
      const order = w.addOrder(a);
      const draft = await createInvoice(w.deps, a.actor, fields(a, { items: [{ kind: "order", orderId: order.id }] }));
      await sendInvoice(w.deps, a.actor, draft.id);

      w.state.failTransitionOnce = true;
      await expectApi(voidInvoice(w.deps, a.actor, draft.id, "Bekor"), 409, "ORDER_STATUS_MISMATCH");
      expect((await getInvoice(w.deps, a.companyId, draft.id)).status).toBe("VOID");
      expect(w.orderStatus(order.id)).toBe("INVOICED");

      await syncVoidedOrders(w.deps, a.actor, draft.id, "Bekor");
      expect(w.orderStatus(order.id)).toBe("DELIVERED");
      await syncVoidedOrders(w.deps, a.actor, draft.id, "Bekor");
      expect(w.orderEvents).toHaveLength(2);
    });

    it("never rolls back an order that has moved on to another active invoice", async () => {
      const order = w.addOrder(a);
      const first = await createInvoice(w.deps, a.actor, fields(a, { items: [{ kind: "order", orderId: order.id }] }));
      await sendInvoice(w.deps, a.actor, first.id);
      w.state.failTransitionOnce = true;
      await expectApi(voidInvoice(w.deps, a.actor, first.id, "Bekor"), 409, "ORDER_STATUS_MISMATCH");

      w.setOrderStatus(order.id, "DELIVERED");
      const second = await createInvoice(w.deps, a.actor, fields(a, { items: [{ kind: "order", orderId: order.id }] }));
      await sendInvoice(w.deps, a.actor, second.id);
      expect(w.orderStatus(order.id)).toBe("INVOICED");

      await syncVoidedOrders(w.deps, a.actor, first.id, "Bekor");
      expect(w.orderStatus(order.id)).toBe("INVOICED");
    });

    it("only repairs invoices that are void", async () => {
      const draft = await createInvoice(w.deps, a.actor, fields(a));
      await expectApi(syncVoidedOrders(w.deps, a.actor, draft.id, "Bekor"), 409, "INVOICE_NOT_VOID");
    });

    it("refuses to void while active payments exist", async () => {
      const draft = await createInvoice(w.deps, a.actor, fields(a));
      await sendInvoice(w.deps, a.actor, draft.id);
      w.setPaid(draft.id, 100_000n);
      await expectApi(voidInvoice(w.deps, a.actor, draft.id, "Bekor"), 409, "HAS_ACTIVE_PAYMENTS");
    });

    it("refuses void and paid invoices, and a missing reason", async () => {
      const first = await createInvoice(w.deps, a.actor, fields(a));
      await voidInvoice(w.deps, a.actor, first.id, "Bekor");
      await expectApi(voidInvoice(w.deps, a.actor, first.id, "Yana"), 409, "INVOICE_NOT_VOIDABLE");

      const second = await createInvoice(w.deps, a.actor, fields(a));
      await expectApi(voidInvoice(w.deps, a.actor, second.id, "   "), 400, "VALIDATION_FAILED");
    });
  });

  describe("rollbackOrderStatus", () => {
    it("rolls INVOICED back to DELIVERED with one event and one audit row", async () => {
      const order = w.addOrder(a, { status: "INVOICED" });
      const result = await rollbackOrderStatus(w.deps, a.actor, order.id, "INVOICED", "DELIVERED", "Hisob bekor");

      expect(result.status).toBe("DELIVERED");
      expect(w.orderStatus(order.id)).toBe("DELIVERED");
      expect(w.orderEvents).toHaveLength(1);
      expect(w.orderEvents[0]).toMatchObject({ type: "STATUS_CHANGE", orderId: order.id, from: "INVOICED", to: "DELIVERED" });
      expect(w.orderEvents[0]?.note).toContain("Hisob bekor");
      expect(w.audit).toHaveLength(1);
      expect(w.audit[0]).toMatchObject({
        companyId: a.companyId,
        actorId: a.actor.userId,
        action: "order.status_rollback",
        entityType: "Order",
        entityId: order.id,
        before: { status: "INVOICED" },
        after: { status: "DELIVERED", reason: "Hisob bekor" },
      });
    });

    it("keeps the real delivery time on INVOICED -> DELIVERED", async () => {
      const deliveredAt = new Date(Date.UTC(2026, 10, 22, 14, 30));
      const order = w.addOrder(a, { status: "INVOICED", actualDeliveryAt: deliveredAt });
      expect(deliveredAt.getTime()).not.toBe(w.dw.world.deps.now().getTime());

      const result = await rollbackOrderStatus(w.deps, a.actor, order.id, "INVOICED", "DELIVERED", "Hisob bekor");

      expect(result.actualDeliveryAt).toEqual(deliveredAt);
      expect(w.order(order.id).actualDeliveryAt).toEqual(deliveredAt);
      expect(w.orderEvents[0]?.at).toEqual(deliveredAt);
    });

    it("falls back to now only when there is no delivery time", async () => {
      const order = w.addOrder(a, { status: "INVOICED", actualDeliveryAt: null });
      const now = w.dw.world.deps.now();

      const result = await rollbackOrderStatus(w.deps, a.actor, order.id, "INVOICED", "DELIVERED", "Hisob bekor");

      expect(result.actualDeliveryAt).toEqual(now);
      expect(w.orderEvents[0]?.at).toEqual(now);
    });

    it("creates exactly one STATUS_CHANGE event per rollback", async () => {
      const first = w.addOrder(a, { status: "INVOICED" });
      const second = w.addOrder(a, { status: "PAID" });

      await rollbackOrderStatus(w.deps, a.actor, first.id, "INVOICED", "DELIVERED", "Bir");
      expect(w.orderEvents.filter((event) => event.orderId === first.id && event.type === "STATUS_CHANGE")).toHaveLength(1);
      expect(w.orderEvents).toHaveLength(1);

      await rollbackOrderStatus(w.deps, a.actor, second.id, "PAID", "INVOICED", "Ikki");
      expect(w.orderEvents.filter((event) => event.orderId === second.id && event.type === "STATUS_CHANGE")).toHaveLength(1);
      expect(w.orderEvents).toHaveLength(2);
      expect(w.audit).toHaveLength(2);
    });

    it("rolls PAID back to INVOICED and leaves the delivery time alone", async () => {
      const deliveredAt = new Date(Date.UTC(2026, 10, 22, 14, 30));
      const order = w.addOrder(a, { status: "PAID", actualDeliveryAt: deliveredAt });
      await rollbackOrderStatus(w.deps, a.actor, order.id, "PAID", "INVOICED", "To'lov bekor");
      expect(w.orderStatus(order.id)).toBe("INVOICED");
      expect(w.order(order.id).actualDeliveryAt).toEqual(deliveredAt);
      expect(w.orderEvents).toHaveLength(1);
      expect(w.orderEvents[0]).toMatchObject({ from: "PAID", to: "INVOICED" });
      expect(w.audit[0]).toMatchObject({ action: "order.status_rollback", before: { status: "PAID" }, after: { status: "INVOICED" } });
    });

    it("allows exactly two transitions", () => {
      const allowed = ALL_STATUSES.flatMap((from) => ALL_STATUSES.filter((to) => isAllowedRollback(from, to)).map((to) => `${from}>${to}`));
      expect(allowed).toEqual(["INVOICED>DELIVERED", "PAID>INVOICED"]);
    });

    it("rejects every other transition and changes nothing", async () => {
      for (const from of ALL_STATUSES) {
        for (const to of ALL_STATUSES) {
          if (isAllowedRollback(from, to)) continue;
          const order = w.addOrder(a, { status: from });
          await expectApi(rollbackOrderStatus(w.deps, a.actor, order.id, from, to, "Sabab"), 409, "ROLLBACK_NOT_ALLOWED");
          expect(w.orderStatus(order.id)).toBe(from);
        }
      }
      expect(w.orderEvents).toHaveLength(0);
      expect(w.audit).toHaveLength(0);
    });

    it("answers 409 when the order is not in the expected status", async () => {
      const order = w.addOrder(a, { status: "DELIVERED" });
      await expectApi(rollbackOrderStatus(w.deps, a.actor, order.id, "INVOICED", "DELIVERED", "Sabab"), 409, "ORDER_STATUS_MISMATCH");
      const paidOrder = w.addOrder(a, { status: "PAID" });
      await expectApi(rollbackOrderStatus(w.deps, a.actor, paidOrder.id, "INVOICED", "DELIVERED", "Sabab"), 409, "ORDER_STATUS_MISMATCH");
      expect(w.orderEvents).toHaveLength(0);
      expect(w.audit).toHaveLength(0);
    });

    it("answers 409 when the status changed under the compare-and-set", async () => {
      const order = w.addOrder(a, { status: "INVOICED" });
      w.state.failTransitionOnce = true;
      await expectApi(rollbackOrderStatus(w.deps, a.actor, order.id, "INVOICED", "DELIVERED", "Sabab"), 409, "ORDER_STATUS_MISMATCH");
      expect(w.orderEvents).toHaveLength(0);
      expect(w.audit).toHaveLength(0);
    });

    it("requires a reason and hides orders of other companies", async () => {
      const order = w.addOrder(a, { status: "INVOICED" });
      await expectApi(rollbackOrderStatus(w.deps, a.actor, order.id, "INVOICED", "DELIVERED", "   "), 400, "VALIDATION_FAILED");
      await expectApi(rollbackOrderStatus(w.deps, b.actor, order.id, "INVOICED", "DELIVERED", "Sabab"), 404, "ORDER_NOT_FOUND");
      expect(w.orderStatus(order.id)).toBe("INVOICED");
    });
  });

  describe("the public order status flow stays forward-only", () => {
    const owner = (): OrdersActor => ({ companyId: a.companyId, userId: a.actor.userId, role: "OWNER", driverId: null });

    it("refuses INVOICED -> DELIVERED, with and without the finance flag", async () => {
      const order = w.addOrder(a, { status: "INVOICED" });
      await expectApi(changeStatus(w.deps, owner(), order.id, "DELIVERED"), 409, "INVALID_TRANSITION");
      await expectApi(changeStatus(w.deps, owner(), order.id, "DELIVERED", { allowFinance: true }), 409, "INVALID_TRANSITION");
      expect(w.orderStatus(order.id)).toBe("INVOICED");
    });

    it("refuses PAID -> INVOICED, with and without the finance flag", async () => {
      const order = w.addOrder(a, { status: "PAID" });
      await expectApi(changeStatus(w.deps, owner(), order.id, "INVOICED"), 409, "STATUS_MANAGED_BY_FINANCE");
      await expectApi(changeStatus(w.deps, owner(), order.id, "INVOICED", { allowFinance: true }), 409, "INVALID_TRANSITION");
      expect(w.orderStatus(order.id)).toBe("PAID");
    });

    it("refuses a backward move through the HTTP handler", async () => {
      const order = w.addOrder(a, { status: "INVOICED" });
      const cookie = await w.dw.world.cookieFor(a.actor.userId);
      const response = await handleChangeStatus(
        jsonRequest("POST", `/api/orders/${order.id}/status`, { body: { status: "DELIVERED" }, cookie }),
        w.deps,
        order.id,
      );
      expect(response.status).toBe(409);
      expect(await bodyOf(response)).toMatchObject({ error: { code: "INVALID_TRANSITION" } });
      expect(w.orderStatus(order.id)).toBe("INVOICED");
      expect(w.orderEvents).toHaveLength(0);
    });
  });

  describe("tenant isolation", () => {
    it("hides invoices of another company on every operation", async () => {
      const mine = await createInvoice(w.deps, a.actor, fields(a));
      await expectApi(getInvoice(w.deps, b.companyId, mine.id), 404, "NOT_FOUND");
      await expectApi(updateInvoice(w.deps, b.actor, mine.id, { notes: "x" }), 404, "NOT_FOUND");
      await expectApi(sendInvoice(w.deps, b.actor, mine.id), 404, "NOT_FOUND");
      await expectApi(voidInvoice(w.deps, b.actor, mine.id, "Bekor"), 404, "NOT_FOUND");
      await expectApi(syncInvoicedOrders(w.deps, b.actor, mine.id), 404, "NOT_FOUND");
      await expectApi(syncVoidedOrders(w.deps, b.actor, mine.id, "Bekor"), 404, "NOT_FOUND");
      expect((await getInvoice(w.deps, a.companyId, mine.id)).status).toBe("DRAFT");
    });

    it("lists only the caller's invoices and filters by status", async () => {
      const draft = await createInvoice(w.deps, a.actor, fields(a));
      const other = await createInvoice(w.deps, a.actor, fields(a));
      await createInvoice(w.deps, b.actor, fields(b));
      await sendInvoice(w.deps, a.actor, other.id);

      const base = { q: null, status: null, clientId: null, from: null, to: null, overdueOnly: false, now: w.dw.world.deps.now(), limit: 50, offset: 0 };
      const all = await listInvoices(w.deps, a.companyId, base);
      expect(all.total).toBe(2);
      expect(all.items.every((item) => item.companyId === a.companyId)).toBe(true);
      const drafts = await listInvoices(w.deps, a.companyId, { ...base, status: "DRAFT" });
      expect(drafts.items.map((item) => item.id)).toEqual([draft.id]);
      expect((await listInvoices(w.deps, b.companyId, base)).total).toBe(1);
    });
  });
});

describe("deriveInvoiceStatus", () => {
  it.each<[bigint, bigint, InvoiceStatus]>([
    [100n, 0n, "SENT"],
    [100n, 1n, "PARTIAL"],
    [100n, 99n, "PARTIAL"],
    [100n, 100n, "PAID"],
    [100n, 101n, "PAID"],
  ])("total %s paid %s -> %s", (total, paidAmount, expected) => {
    expect(deriveInvoiceStatus(total, paidAmount)).toBe(expected);
  });
});

describe("isOverdue", () => {
  const now = new Date(Date.UTC(2026, 11, 1));
  const past = new Date(Date.UTC(2026, 10, 1));
  const future = new Date(Date.UTC(2026, 11, 20));

  it("is true only for issued, unpaid invoices past their due date", () => {
    expect(isOverdue({ status: "SENT", dueDate: past }, now)).toBe(true);
    expect(isOverdue({ status: "PARTIAL", dueDate: past }, now)).toBe(true);
    expect(isOverdue({ status: "SENT", dueDate: future }, now)).toBe(false);
    expect(isOverdue({ status: "SENT", dueDate: null }, now)).toBe(false);
    expect(isOverdue({ status: "PAID", dueDate: past }, now)).toBe(false);
    expect(isOverdue({ status: "DRAFT", dueDate: past }, now)).toBe(false);
    expect(isOverdue({ status: "VOID", dueDate: past }, now)).toBe(false);
  });
});