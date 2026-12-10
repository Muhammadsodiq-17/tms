import { describe, expect, it } from "vitest";
import { TENANT_ROLES, isDefaultAllowed } from "@/server/permissions/defaults";
import { createFinanceWorld, json, type FinSetup, type FinanceWorld } from "../../../tests/helpers/finance";

interface PaymentJson {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  clientId: string;
  amountMinor: string;
  appliedMinor: string;
  currency: string;
  method: string;
  paidAt: string;
  reference: string | null;
  notes: string | null;
  voidedAt: string | null;
}
interface InvoiceJson {
  id: string;
  status: string;
  paidMinor: string;
  balanceMinor: string;
}
interface TotalsJson {
  period: { from: string; to: string };
  clientId: string | null;
  rows: Array<{ clientId: string; currency: string; receivedMinor: string; pendingMinor: string }>;
  byCurrency: Array<{ currency: string; receivedMinor: string; pendingMinor: string }>;
}
interface ErrorJson {
  error: { code: string; issues?: Array<{ path: string; message: string }>; [key: string]: unknown };
}

const errorOf = async (response: Response): Promise<ErrorJson["error"]> => (await json<ErrorJson>(response)).error;

async function two() {
  const world = createFinanceWorld();
  const a = await world.setup("A", "+998900000001");
  const b = await world.setup("B", "+998900000002");
  return { world, a, b };
}

const call = (world: FinanceWorld, s: FinSetup, method: string, path: string, requestBody?: unknown) =>
  world.call(method, path, { cookie: s.cookie, ...(requestBody === undefined ? {} : { body: requestBody }) });

const pay = (world: FinanceWorld, s: FinSetup, invoiceId: string, overrides: Record<string, unknown> = {}) =>
  call(world, s, "POST", `/api/invoices/${invoiceId}/payments`, { amountMinor: "400000", currency: "UZS", method: "TRANSFER", ...overrides });

async function paid(world: FinanceWorld, s: FinSetup, invoiceId: string, overrides: Record<string, unknown> = {}): Promise<PaymentJson> {
  const response = await pay(world, s, invoiceId, overrides);
  if (response.status !== 201) throw new Error(`payment failed: ${response.status} ${await response.text()}`);
  return (await json<{ payment: PaymentJson }>(response)).payment;
}

const paymentCount = async (world: FinanceWorld, s: FinSetup): Promise<number> =>
  (await json<{ total: number }>(await call(world, s, "GET", "/api/payments?includeVoided=true"))).total;

describe("record payment", () => {
  it("moves the invoice SENT -> PARTIAL -> PAID and its orders INVOICED -> PAID on the last payment", async () => {
    const { world, a } = await two();
    const order = world.addOrder(a, "INVOICED");
    const invoice = world.addInvoice(a, { totalMinor: 1_000_000n, orderIds: [order.id] });

    const first = await pay(world, a, invoice.id, { reference: "  TR-1  ", notes: "Birinchi to'lov" });
    expect(first.status).toBe(201);
    const firstBody = await json<{ payment: Record<string, unknown>; invoice: InvoiceJson }>(first);
    expect(firstBody.payment).toMatchObject({
      invoiceId: invoice.id, invoiceNumber: invoice.number, amountMinor: "400000", appliedMinor: "400000", currency: "UZS", method: "TRANSFER",
      reference: "TR-1", notes: "Birinchi to'lov", voidedAt: null,
    });
    for (const hidden of ["companyId", "exchangeRateScaled", "recordedById"]) expect(firstBody.payment, hidden).not.toHaveProperty(hidden);
    expect(firstBody.invoice).toMatchObject({ status: "PARTIAL", paidMinor: "400000", balanceMinor: "600000" });
    expect(world.orderStatus(order.id)).toBe("INVOICED");

    const second = await pay(world, a, invoice.id, { amountMinor: "600000" });
    expect((await json<{ invoice: InvoiceJson }>(second)).invoice).toMatchObject({ status: "PAID", balanceMinor: "0" });
    expect(world.orderStatus(order.id)).toBe("PAID");
    expect(world.audit.filter((entry) => entry.action === "payment.record")).toHaveLength(2);
    expect(world.audit[0]).toMatchObject({ action: "payment.record", companyId: a.companyId, actorId: a.ownerId, entityType: "Payment" });
  });

  it("reads paidAt as a day or a UTC instant and defaults it to now", async () => {
    const { world, a } = await two();
    const invoice = world.addInvoice(a, { totalMinor: 1_000_000n });
    expect((await paid(world, a, invoice.id, { amountMinor: "1000", paidAt: "2026-01-15" })).paidAt).toBe("2026-01-15T00:00:00.000Z");
    expect((await paid(world, a, invoice.id, { amountMinor: "1000", paidAt: "2026-01-15T09:30:00Z" })).paidAt).toBe("2026-01-15T09:30:00.000Z");
    const defaulted = await paid(world, a, invoice.id, { amountMinor: "1000" });
    expect(Math.abs(Date.parse(defaulted.paidAt) - world.deps.now().getTime())).toBeLessThan(5_000);
  });

  it("refuses a payment in the future or with a date it cannot read", async () => {
    const { world, a } = await two();
    const invoice = world.addInvoice(a);
    const future = await pay(world, a, invoice.id, { paidAt: "2099-01-01" });
    expect(future.status).toBe(400);
    expect(await errorOf(future)).toMatchObject({ code: "VALIDATION_FAILED", issues: [{ path: "paidAt", message: "IN_THE_FUTURE" }] });
    for (const paidAt of ["15.01.2026", "2026-02-30", "2026-01-15T25:00:00Z", "yesterday"]) {
      expect((await pay(world, a, invoice.id, { paidAt })).status, paidAt).toBe(400);
    }
    expect(await paymentCount(world, a)).toBe(0);
  });

  it("refuses an overpayment and reports what is still owed", async () => {
    const { world, a } = await two();
    const invoice = world.addInvoice(a, { totalMinor: 1_000_000n });
    const tooMuch = await pay(world, a, invoice.id, { amountMinor: "1000001" });
    expect(tooMuch.status).toBe(400);
    expect(await errorOf(tooMuch)).toMatchObject({ code: "OVERPAYMENT", remainingMinor: "1000000" });

    await paid(world, a, invoice.id);
    const again = await pay(world, a, invoice.id, { amountMinor: "700000" });
    expect(again.status).toBe(400);
    expect(await errorOf(again)).toMatchObject({ code: "OVERPAYMENT", remainingMinor: "600000" });
    expect(world.invoice(invoice.id)).toMatchObject({ status: "PARTIAL", paidMinor: 400_000n });

    await paid(world, a, invoice.id, { amountMinor: "600000" });
    const onPaid = await pay(world, a, invoice.id, { amountMinor: "1" });
    expect(await errorOf(onPaid)).toMatchObject({ code: "OVERPAYMENT", remainingMinor: "0" });
    expect(await paymentCount(world, a)).toBe(2);
  });

  it("refuses another currency than the invoice's", async () => {
    const { world, a } = await two();
    const invoice = world.addInvoice(a);
    const response = await pay(world, a, invoice.id, { currency: "USD" });
    expect(response.status).toBe(400);
    expect(await errorOf(response)).toMatchObject({ code: "CURRENCY_MISMATCH", expected: "UZS", received: "USD" });
  });

  it.each(["DRAFT", "VOID"] as const)("refuses a payment on a %s invoice", async (status) => {
    const { world, a } = await two();
    const invoice = world.addInvoice(a, { status });
    const response = await pay(world, a, invoice.id);
    expect(response.status).toBe(409);
    expect(await errorOf(response)).toMatchObject({ code: "INVOICE_NOT_PAYABLE", status });
  });

  it.each([
    ["a zero amount", { amountMinor: "0" }],
    ["a decimal amount", { amountMinor: "12.5" }],
    ["a negative amount", { amountMinor: "-5" }],
    ["an empty amount", { amountMinor: "" }],
    ["an amount as a number", { amountMinor: 1000 }],
    ["an amount of 17 digits", { amountMinor: "10000000000000000" }],
    ["a missing amount", { amountMinor: undefined }],
    ["an unknown method", { method: "BITCOIN" }],
    ["an unknown currency", { currency: "GBP" }],
    ["a reference over 100 characters", { reference: "r".repeat(101) }],
    ["notes over 500 characters", { notes: "n".repeat(501) }],
    ["a smuggled appliedMinor", { appliedMinor: "999999999" }],
    ["a smuggled exchangeRateScaled", { exchangeRateScaled: "1" }],
    ["a smuggled invoiceId", { invoiceId: "invoice_x" }],
    ["a smuggled companyId", { companyId: "company_x" }],
    ["a smuggled recordedById", { recordedById: "user_x" }],
    ["a smuggled voidedAt", { voidedAt: "2026-01-01T00:00:00Z" }],
  ])("rejects %s with 400", async (_name, overrides) => {
    const { world, a } = await two();
    const invoice = world.addInvoice(a);
    const response = await pay(world, a, invoice.id, overrides);
    expect(response.status).toBe(400);
    expect((await errorOf(response)).code).toBe("VALIDATION_FAILED");
    expect(await paymentCount(world, a)).toBe(0);
    expect(world.invoice(invoice.id).paidMinor).toBe(0n);
  });

  it("answers 404 for an unknown or malformed invoice id and 415 for a body that is not JSON", async () => {
    const { world, a } = await two();
    expect((await pay(world, a, "invoice_missing")).status).toBe(404);
    expect((await pay(world, a, "..%2Fx")).status).toBe(404);
    const invoice = world.addInvoice(a);
    const plain = await world.raw("POST", `/api/invoices/${invoice.id}/payments`, { cookie: a.cookie, body: "x", contentType: "text/plain" });
    expect(plain.status).toBe(415);
  });
});

describe("void payment", () => {
  it("voids a payment: the invoice and its orders go back one step, once", async () => {
    const { world, a } = await two();
    const order = world.addOrder(a, "INVOICED");
    const invoice = world.addInvoice(a, { totalMinor: 1_000_000n, orderIds: [order.id] });
    const payment = await paid(world, a, invoice.id, { amountMinor: "1000000" });
    expect(world.orderStatus(order.id)).toBe("PAID");

    const response = await call(world, a, "POST", `/api/payments/${payment.id}/void`, { reason: "Noto'g'ri kiritilgan" });
    expect(response.status).toBe(200);
    const body = await json<{ payment: PaymentJson; invoice: InvoiceJson }>(response);
    expect(body.payment.voidedAt).toEqual(expect.any(String));
    expect(body.invoice).toMatchObject({ status: "SENT", paidMinor: "0", balanceMinor: "1000000" });
    expect(world.orderStatus(order.id)).toBe("INVOICED");
    expect(world.audit.find((entry) => entry.action === "payment.void")).toMatchObject({ companyId: a.companyId, actorId: a.ownerId });

    const twice = await call(world, a, "POST", `/api/payments/${payment.id}/void`, { reason: "Yana" });
    expect(twice.status).toBe(409);
    expect((await errorOf(twice)).code).toBe("PAYMENT_ALREADY_VOID");
  });

  it("keeps the payment when an order is no longer PAID", async () => {
    const { world, a } = await two();
    const order = world.addOrder(a, "INVOICED");
    const invoice = world.addInvoice(a, { totalMinor: 500_000n, orderIds: [order.id] });
    const payment = await paid(world, a, invoice.id, { amountMinor: "500000" });
    world.setOrderStatus(order.id, "DELIVERED");
    const response = await call(world, a, "POST", `/api/payments/${payment.id}/void`, { reason: "Xato" });
    expect(response.status).toBe(409);
    expect(await errorOf(response)).toMatchObject({ code: "ORDER_STATUS_MISMATCH", orderId: order.id, expected: "PAID", status: "DELIVERED" });
    expect(world.payment(payment.id).voidedAt).toBeNull();
    expect(world.invoice(invoice.id).status).toBe("PAID");
  });

  it.each([[{}], [{ reason: "" }], [{ reason: "x".repeat(301) }], [{ reason: "Xato", appliedMinor: "1" }]])("rejects the void body %j", async (voidBody) => {
    const { world, a } = await two();
    const payment = await paid(world, a, world.addInvoice(a).id);
    expect((await call(world, a, "POST", `/api/payments/${payment.id}/void`, voidBody)).status).toBe(400);
    expect(world.payment(payment.id).voidedAt).toBeNull();
  });

  it("answers 404 for an unknown payment", async () => {
    const { world, a } = await two();
    expect((await call(world, a, "POST", "/api/payments/payment_missing/void", { reason: "Xato" })).status).toBe(404);
  });
});

describe("list and get", () => {
  it("lists active payments, optionally with voided ones, and filters them", async () => {
    const { world, a } = await two();
    const other = world.dw.addClient(a.companyId, "Boshqa");
    const first = world.addInvoice(a, { totalMinor: 5_000_000n });
    const second = world.addInvoice({ ...a, clientId: other.id, clientName: other.name }, { totalMinor: 5_000_000n });
    const january = await paid(world, a, first.id, { paidAt: "2026-01-15" });
    const february = await paid(world, a, first.id, { paidAt: "2026-02-15" });
    const third = await paid(world, a, second.id, { paidAt: "2026-01-20" });
    await call(world, a, "POST", `/api/payments/${third.id}/void`, { reason: "Xato" });

    const list = async (query: string) => json<{ items: PaymentJson[]; total: number }>(await call(world, a, "GET", `/api/payments${query}`));
    const ids = (page: { items: PaymentJson[] }): string[] => page.items.map((item) => item.id).sort();
    expect(ids(await list(""))).toEqual([january.id, february.id].sort());
    expect((await list("?includeVoided=true")).total).toBe(3);
    expect((await list("?includeVoided=1")).total).toBe(3);
    expect(ids(await list(`?invoiceId=${first.id}`))).toEqual([january.id, february.id].sort());
    expect(ids(await list(`?clientId=${other.id}&includeVoided=true`))).toEqual([third.id]);
    expect(ids(await list("?from=2026-01-01&to=2026-01-31"))).toEqual([january.id]);
    expect((await list("?limit=1&offset=1")).items).toHaveLength(1);
    for (const bad of ["?from=2026-13-01", "?from=2026-03-01&to=2026-02-01", "?limit=0", "?limit=101", "?invoiceId=a%20b", "?includeVoided=maybe"]) {
      expect((await call(world, a, "GET", `/api/payments${bad}`)).status, bad).toBe(400);
    }
  });

  it("returns one payment and 404 for unknown or malformed ids", async () => {
    const { world, a } = await two();
    const payment = await paid(world, a, world.addInvoice(a).id);
    const response = await call(world, a, "GET", `/api/payments/${payment.id}`);
    expect(response.status).toBe(200);
    expect((await json<{ payment: PaymentJson }>(response)).payment).toMatchObject({ id: payment.id, amountMinor: "400000" });
    for (const id of ["payment_missing", "..%2Fx", "a".repeat(80)]) expect((await call(world, a, "GET", `/api/payments/${id}`)).status, id).toBe(404);
  });
});

describe("summary: received and pending per period, per client, per currency", () => {
  async function seeded() {
    const { world, a, b } = await two();
    const second = world.dw.addClient(a.companyId, "Ikkinchi mijoz");
    const secondSetup: FinSetup = { ...a, clientId: second.id, clientName: second.name };
    const uzs = world.addInvoice(a, { totalMinor: 1_000_000n });
    const usd = world.addInvoice(a, { totalMinor: 50_000n, currency: "USD" });
    const unpaid = world.addInvoice(secondSetup, { totalMinor: 300_000n });
    const uzsPayment = await paid(world, a, uzs.id, { paidAt: "2026-01-15" });
    await paid(world, a, usd.id, { amountMinor: "20000", currency: "USD", paidAt: "2026-01-16" });
    return { world, a, b, second, uzs, usd, unpaid, uzsPayment };
  }
  const summary = async (world: FinanceWorld, s: FinSetup, query: string) => json<TotalsJson>(await call(world, s, "GET", `/api/payments/summary${query}`));
  const row = (totals: TotalsJson, clientId: string, currency: string) => totals.rows.find((item) => item.clientId === clientId && item.currency === currency);
  const block = (totals: TotalsJson, currency: string) => totals.byCurrency.find((item) => item.currency === currency);

  it("keeps every currency in its own row and block", async () => {
    const { world, a, second } = await seeded();
    const totals = await summary(world, a, "?from=2026-01-01&to=2026-01-31");
    expect(totals.period).toEqual({ from: "2026-01-01", to: "2026-01-31" });
    expect(row(totals, a.clientId, "UZS")).toMatchObject({ receivedMinor: "400000", pendingMinor: "600000" });
    expect(row(totals, a.clientId, "USD")).toMatchObject({ receivedMinor: "20000", pendingMinor: "30000" });
    expect(row(totals, second.id, "UZS")).toMatchObject({ receivedMinor: "0", pendingMinor: "300000" });
    expect(block(totals, "UZS")).toEqual({ currency: "UZS", receivedMinor: "400000", pendingMinor: "900000" });
    expect(block(totals, "USD")).toEqual({ currency: "USD", receivedMinor: "20000", pendingMinor: "30000" });
    expect(totals.byCurrency).toHaveLength(2);
  });

  it("filters by client, ignores other periods and drops voided payments", async () => {
    const { world, a, second, uzsPayment } = await seeded();
    const onlySecond = await summary(world, a, `?from=2026-01-01&to=2026-01-31&clientId=${second.id}`);
    expect(onlySecond.clientId).toBe(second.id);
    expect(onlySecond.rows).toHaveLength(1);
    expect((await summary(world, a, "?from=2026-03-01&to=2026-03-31")).rows).toEqual([]);

    await call(world, a, "POST", `/api/payments/${uzsPayment.id}/void`, { reason: "Xato" });
    const afterVoid = await summary(world, a, "?from=2026-01-01&to=2026-01-31");
    expect(row(afterVoid, a.clientId, "UZS")).toMatchObject({ receivedMinor: "0", pendingMinor: "1000000" });
  });

  it("uses the current UTC month when no period is given", async () => {
    const { world, a } = await two();
    const invoice = world.addInvoice(a, { totalMinor: 1_000_000n });
    await paid(world, a, invoice.id, { amountMinor: "250000" });
    const now = world.deps.now();
    const lastDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
    const totals = await summary(world, a, "");
    expect(totals.period).toEqual({ from: `${now.toISOString().slice(0, 7)}-01`, to: lastDay.toISOString().slice(0, 10) });
    expect(block(totals, "UZS")?.receivedMinor).toBe("250000");
  });

  it.each(["?from=2026-01-01", "?to=2026-01-31", "?from=2026-02-01&to=2026-01-01", "?from=2025-01-01&to=2026-12-31", "?from=2026-13-01&to=2026-12-31", "?from=2026-01-01&to=2026-01-31&clientId=a%20b"])(
    "rejects the period %s",
    async (query) => {
      const { world, a } = await two();
      expect((await call(world, a, "GET", `/api/payments/summary${query}`)).status).toBe(400);
    },
  );
});

describe("permissions", () => {
  it.each(TENANT_ROLES)("%s gets what the FINANCE matrix allows", async (role) => {
    const { world, a } = await two();
    const index = TENANT_ROLES.indexOf(role);
    const cookie = role === "OWNER" ? a.cookie : (await world.login(a, role, `+99890500000${index}`)).cookie;
    const staff = role !== "DRIVER";
    const view = staff && isDefaultAllowed(role, "FINANCE", "VIEW");
    const edit = staff && isDefaultAllowed(role, "FINANCE", "EDIT");
    const remove = staff && isDefaultAllowed(role, "FINANCE", "DELETE");
    const invoice = world.addInvoice(a, { totalMinor: 10_000_000n });
    const existing = await paid(world, a, invoice.id, { amountMinor: "1000" });
    const toVoid = await paid(world, a, invoice.id, { amountMinor: "2000" });
    const as = (method: string, path: string, requestBody?: unknown) => world.call(method, path, { cookie, ...(requestBody === undefined ? {} : { body: requestBody }) });

    expect((await as("GET", "/api/payments")).status, "list").toBe(view ? 200 : 403);
    expect((await as("GET", "/api/payments/summary")).status, "summary").toBe(view ? 200 : 403);
    expect((await as("GET", `/api/payments/${existing.id}`)).status, "get").toBe(view ? 200 : 403);
    expect((await as("POST", `/api/invoices/${invoice.id}/payments`, { amountMinor: "3000", currency: "UZS", method: "CASH" })).status, "record").toBe(edit ? 201 : 403);
    expect((await as("POST", `/api/payments/${toVoid.id}/void`, { reason: "Xato" })).status, "void").toBe(remove ? 200 : 403);
  });

  it("answers 401 to anonymous callers on every payment route", async () => {
    const { world, a } = await two();
    const invoice = world.addInvoice(a);
    const payment = await paid(world, a, invoice.id);
    const anonymous = [
      world.call("GET", "/api/payments"), world.call("GET", "/api/payments/summary"), world.call("GET", `/api/payments/${payment.id}`),
      world.call("POST", `/api/invoices/${invoice.id}/payments`, { body: { amountMinor: "1000", currency: "UZS", method: "CASH" } }),
      world.call("POST", `/api/payments/${payment.id}/void`, { body: { reason: "Xato" } }),
    ];
    expect((await Promise.all(anonymous)).map((response) => response.status)).toEqual(Array(5).fill(401));
    expect(world.payment(payment.id).voidedAt).toBeNull();
  });

  it("rejects a foreign origin on writes", async () => {
    const { world, a } = await two();
    const invoice = world.addInvoice(a);
    const payment = await paid(world, a, invoice.id);
    const record = await world.call("POST", `/api/invoices/${invoice.id}/payments`, { cookie: a.cookie, origin: "https://evil.example", body: { amountMinor: "1000", currency: "UZS", method: "CASH" } });
    const voided = await world.call("POST", `/api/payments/${payment.id}/void`, { cookie: a.cookie, origin: "https://evil.example", body: { reason: "Xato" } });
    expect([record.status, voided.status]).toEqual([403, 403]);
    expect(await paymentCount(world, a)).toBe(1);
    expect(world.payment(payment.id).voidedAt).toBeNull();
  });
});

describe("tenant isolation", () => {
  it("company B cannot read, record on or void company A's payments", async () => {
    const { world, a, b } = await two();
    const invoice = world.addInvoice(a, { totalMinor: 1_000_000n });
    const payment = await paid(world, a, invoice.id);
    const mine = await paid(world, b, world.addInvoice(b).id);

    for (const [method, path, requestBody] of [
      ["GET", `/api/payments/${payment.id}`, undefined],
      ["POST", `/api/payments/${payment.id}/void`, { reason: "Hijack" }],
      ["POST", `/api/invoices/${invoice.id}/payments`, { amountMinor: "1000", currency: "UZS", method: "CASH" }],
    ] as const) {
      const response = await call(world, b, method, path, requestBody);
      expect(response.status, `${method} ${path}`).toBe(404);
      expect(await response.json()).toEqual({ error: { code: "NOT_FOUND" } });
    }
    expect((await json<{ items: PaymentJson[] }>(await call(world, b, "GET", "/api/payments?includeVoided=true"))).items.map((item) => item.id)).toEqual([mine.id]);
    expect((await json<{ items: PaymentJson[] }>(await call(world, b, "GET", `/api/payments?invoiceId=${invoice.id}`))).items).toEqual([]);
    expect(world.payment(payment.id).voidedAt).toBeNull();
    expect(world.invoice(invoice.id)).toMatchObject({ status: "PARTIAL", paidMinor: 400_000n });
  });

  it("the summary of company B contains nothing of company A, and the client filter cannot cross over", async () => {
    const { world, a, b } = await two();
    await paid(world, a, world.addInvoice(a).id);
    const totals = await json<TotalsJson>(await call(world, b, "GET", "/api/payments/summary"));
    expect(totals.rows).toEqual([]);
    expect(totals.byCurrency).toEqual([]);
    const crossed = await json<TotalsJson>(await call(world, b, "GET", `/api/payments/summary?clientId=${a.clientId}`));
    expect(crossed.rows).toEqual([]);
  });
});
