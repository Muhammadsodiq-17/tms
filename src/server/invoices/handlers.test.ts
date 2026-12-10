import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { TENANT_ROLES, isDefaultAllowed } from "@/server/permissions/defaults";
import { createFinanceWorld, json, type FinSetup, type FinanceWorld } from "../../../tests/helpers/finance";

interface InvoiceJson {
  id: string;
  number: string;
  clientId: string;
  status: string;
  overdue: boolean;
  currency: string;
  issueDate: string;
  dueDate: string | null;
  subtotalMinor: string;
  taxMinor: string;
  totalMinor: string;
  paidMinor: string;
  balanceMinor: string;
  sentAt: string | null;
  voidedAt: string | null;
  items?: Array<{ orderId: string | null; description: string; quantity: number; unitPriceMinor: string; totalMinor: string }>;
}
interface ErrorJson {
  error: { code: string; [key: string]: unknown };
}

const errorOf = async (response: Response): Promise<ErrorJson["error"]> => (await json<ErrorJson>(response)).error;
const invoiceOf = async (response: Response): Promise<InvoiceJson> => (await json<{ invoice: InvoiceJson }>(response)).invoice;

async function two() {
  const world = createFinanceWorld();
  const a = await world.setup("A", "+998900000001");
  const b = await world.setup("B", "+998900000002");
  return { world, a, b };
}

const body = (s: FinSetup, overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  clientId: s.clientId, currency: "UZS", issueDate: "2026-11-25", dueDate: "2026-12-25", items: [], ...overrides,
});

async function draftFor(world: FinanceWorld, s: FinSetup): Promise<InvoiceJson> {
  const order = world.addOrder(s);
  const response = await world.call("POST", "/api/invoices", { cookie: s.cookie, body: body(s, { items: [{ kind: "order", orderId: order.id }] }) });
  if (response.status !== 201) throw new Error(`draft failed: ${response.status} ${await response.text()}`);
  return invoiceOf(response);
}

const call = (world: FinanceWorld, s: FinSetup, method: string, path: string, requestBody?: unknown) =>
  world.call(method, path, { cookie: s.cookie, ...(requestBody === undefined ? {} : { body: requestBody }) });

describe("create invoice", () => {
  it("creates a DRAFT from a DELIVERED order, priced by the order, and leaves the order alone", async () => {
    const { world, a } = await two();
    const order = world.addOrder(a);
    const response = await call(world, a, "POST", "/api/invoices", body(a, { items: [{ kind: "order", orderId: order.id }] }));
    expect(response.status).toBe(201);
    const raw = await json<{ invoice: Record<string, unknown> }>(response);
    expect(raw.invoice).toMatchObject({
      status: "DRAFT", clientId: a.clientId, currency: "UZS", issueDate: "2026-11-25", dueDate: "2026-12-25", overdue: false,
      subtotalMinor: "500000", taxMinor: "0", totalMinor: "500000", paidMinor: "0", balanceMinor: "500000",
    });
    expect(raw.invoice.number).toMatch(/^INV-\d{4}-\d{6}$/);
    expect(raw.invoice.items).toMatchObject([{ orderId: order.id, unitPriceMinor: "500000", quantity: 1 }]);
    for (const hidden of ["companyId", "exchangeRateScaled"]) expect(raw.invoice, hidden).not.toHaveProperty(hidden);
    expect(world.orderStatus(order.id)).toBe("DELIVERED");
    expect(world.audit.at(-1)).toMatchObject({ action: "invoice.create", companyId: a.companyId, actorId: a.ownerId, entityType: "Invoice" });
  });

  it("prices free lines and tax with integer math", async () => {
    const { world, a } = await two();
    const response = await call(world, a, "POST", "/api/invoices", body(a, { taxRateBps: 1200, items: [{ kind: "line", description: "Ombor xizmati", quantity: 2, unitPriceMinor: "100000" }] }));
    expect(response.status).toBe(201);
    expect(await invoiceOf(response)).toMatchObject({ subtotalMinor: "200000", taxMinor: "24000", totalMinor: "224000" });
  });

  it.each(["NEW", "IN_TRANSIT", "INVOICED", "PAID", "CANCELLED"] as const)("refuses an order that is %s", async (status) => {
    const { world, a } = await two();
    const order = world.addOrder(a, status);
    const response = await call(world, a, "POST", "/api/invoices", body(a, { items: [{ kind: "order", orderId: order.id }] }));
    expect(response.status).toBe(409);
    expect(await errorOf(response)).toMatchObject({ code: "ORDER_NOT_DELIVERED", orderId: order.id, status });
  });

  it("refuses an order that is already on a live invoice, and allows it again once that invoice is void", async () => {
    const { world, a } = await two();
    const order = world.addOrder(a);
    const items = [{ kind: "order", orderId: order.id }];
    const first = await invoiceOf(await call(world, a, "POST", "/api/invoices", body(a, { items })));
    const again = await call(world, a, "POST", "/api/invoices", body(a, { items }));
    expect(again.status).toBe(409);
    expect(await errorOf(again)).toMatchObject({ code: "ORDER_ALREADY_INVOICED", orderIds: [order.id] });
    expect((await call(world, a, "POST", `/api/invoices/${first.id}/void`, { reason: "Xato" })).status).toBe(200);
    expect((await call(world, a, "POST", "/api/invoices", body(a, { items }))).status).toBe(201);
  });

  it("refuses an order of another client, another currency, and unknown or inactive clients", async () => {
    const { world, a, b } = await two();
    const order = world.addOrder(a);
    const other = world.dw.addClient(a.companyId, "Boshqa mijoz");
    const items = [{ kind: "order", orderId: order.id }];
    const mismatch = await call(world, a, "POST", "/api/invoices", body(a, { clientId: other.id, items }));
    expect(mismatch.status).toBe(400);
    expect((await errorOf(mismatch)).code).toBe("ORDER_CLIENT_MISMATCH");

    world.setRate(a.companyId, "USD", 12_650_000_000n);
    const currency = await call(world, a, "POST", "/api/invoices", body(a, { currency: "USD", items }));
    expect(currency.status).toBe(400);
    expect((await errorOf(currency)).code).toBe("CURRENCY_MISMATCH");

    const inactive = world.dw.addClient(a.companyId, "Faol emas", { isActive: false });
    const closed = await call(world, a, "POST", "/api/invoices", body(a, { clientId: inactive.id, items: [{ kind: "line", description: "X", quantity: 1, unitPriceMinor: "1000" }] }));
    expect(closed.status).toBe(400);
    expect((await errorOf(closed)).code).toBe("CLIENT_INACTIVE");

    const foreignClient = await call(world, a, "POST", "/api/invoices", body(a, { clientId: b.clientId, items: [{ kind: "line", description: "X", quantity: 1, unitPriceMinor: "1000" }] }));
    expect(foreignClient.status).toBe(404);
    expect((await errorOf(foreignClient)).code).toBe("CLIENT_NOT_FOUND");
  });

  it("answers 409 EXCHANGE_RATE_MISSING for a currency without a stored rate", async () => {
    const { world, a } = await two();
    const response = await call(world, a, "POST", "/api/invoices", body(a, { currency: "USD", items: [{ kind: "line", description: "Freight", quantity: 1, unitPriceMinor: "10000" }] }));
    expect(response.status).toBe(409);
    expect(await errorOf(response)).toMatchObject({ code: "EXCHANGE_RATE_MISSING", currency: "USD" });
  });

  const line = { kind: "line", description: "Xizmat", quantity: 1, unitPriceMinor: "1000" };
  it.each([
    ["no items", { items: [] }],
    ["a missing client", { clientId: undefined }],
    ["an unknown currency", { currency: "GBP", items: [line] }],
    ["an impossible issue date", { issueDate: "2026-02-30", items: [line] }],
    ["a due date before the issue date", { dueDate: "2026-11-01", items: [line] }],
    ["a decimal price", { items: [{ ...line, unitPriceMinor: "12.5" }] }],
    ["a negative price", { items: [{ ...line, unitPriceMinor: "-5" }] }],
    ["a zero price", { items: [{ ...line, unitPriceMinor: "0" }] }],
    ["a zero quantity", { items: [{ ...line, quantity: 0 }] }],
    ["a tax rate above 100%", { taxRateBps: 10_001, items: [line] }],
    ["a smuggled companyId", { companyId: "company_x", items: [line] }],
    ["a smuggled status", { status: "PAID", items: [line] }],
    ["a smuggled paidMinor", { paidMinor: "1000", items: [line] }],
    ["a smuggled number", { number: "INV-1", items: [line] }],
    ["a duplicate order", { items: [{ kind: "order", orderId: "order_a" }, { kind: "order", orderId: "order_a" }] }],
  ])("rejects %s with 400", async (_name, overrides) => {
    const { world, a } = await two();
    const response = await call(world, a, "POST", "/api/invoices", body(a, overrides));
    expect(response.status).toBe(400);
    expect((await errorOf(response)).code).toBe("VALIDATION_FAILED");
    expect(world.audit).toHaveLength(0);
  });

  it("rejects a body that is not JSON", async () => {
    const { world, a } = await two();
    const plain = await world.raw("POST", "/api/invoices", { cookie: a.cookie, body: "x", contentType: "text/plain" });
    expect(plain.status).toBe(415);
    const broken = await world.raw("POST", "/api/invoices", { cookie: a.cookie, body: "{oops", contentType: "application/json" });
    expect(broken.status).toBe(400);
    expect((await errorOf(broken)).code).toBe("INVALID_JSON");
  });
});

describe("list and get", () => {
  it("lists summaries without items, filters them and flags overdue ones", async () => {
    const { world, a } = await two();
    const other = world.dw.addClient(a.companyId, "Boshqa");
    const late = world.addInvoice(a, { status: "SENT", dueDate: new Date(Date.UTC(2026, 0, 20)) });
    const paid = world.addInvoice(a, { status: "PAID", dueDate: new Date(Date.UTC(2026, 0, 20)) });
    const draft = world.addInvoice({ ...a, clientId: other.id, clientName: other.name }, { status: "DRAFT" });
    const list = async (query: string) => json<{ items: Array<InvoiceJson & { items?: unknown }>; total: number }>(await call(world, a, "GET", `/api/invoices${query}`));

    const all = await list("");
    expect(all.total).toBe(3);
    expect(all.items.every((item) => item.items === undefined)).toBe(true);
    expect((await list("?status=PAID")).items.map((item) => item.id)).toEqual([paid.id]);
    expect((await list(`?clientId=${other.id}`)).items.map((item) => item.id)).toEqual([draft.id]);
    expect((await list(`?q=${late.number.toLowerCase()}`)).items.map((item) => item.id)).toEqual([late.id]);
    expect((await list("?overdue=true")).items.map((item) => item.id)).toEqual([late.id]);
    expect(all.items.find((item) => item.id === late.id)?.overdue).toBe(true);
    expect(all.items.find((item) => item.id === paid.id)?.overdue).toBe(false);
    expect((await list("?limit=1&offset=1")).items).toHaveLength(1);
    expect((await list("?from=2026-02-01")).total).toBe(0);
    for (const bad of ["?status=WEIRD", "?limit=0", "?limit=101", "?from=2026-13-01", "?from=2026-03-01&to=2026-02-01", "?clientId=a%20b"]) {
      expect((await call(world, a, "GET", `/api/invoices${bad}`)).status, bad).toBe(400);
    }
  });

  it("returns one invoice with its items and the balance still to pay", async () => {
    const { world, a } = await two();
    const sent = world.addInvoice(a, { status: "SENT", totalMinor: 900_000n });
    const response = await call(world, a, "GET", `/api/invoices/${sent.id}`);
    expect(response.status).toBe(200);
    expect(await invoiceOf(response)).toMatchObject({ id: sent.id, totalMinor: "900000", paidMinor: "0", balanceMinor: "900000", items: [{ description: "Xizmat", totalMinor: "900000" }] });
  });

  it("answers 404 to unknown and malformed ids", async () => {
    const { world, a } = await two();
    for (const id of ["invoice_missing", "..%2Fx", "a".repeat(80)]) expect((await call(world, a, "GET", `/api/invoices/${id}`)).status, id).toBe(404);
  });
});

describe("update, send and void", () => {
  it("edits a DRAFT and locks it after it is sent", async () => {
    const { world, a } = await two();
    const draft = await draftFor(world, a);
    const patched = await call(world, a, "PATCH", `/api/invoices/${draft.id}`, { notes: "To'lov 10 kun ichida", dueDate: null, taxRateBps: 1200 });
    expect(patched.status).toBe(200);
    expect(await invoiceOf(patched)).toMatchObject({ dueDate: null, taxMinor: "60000", totalMinor: "560000" });
    expect((await call(world, a, "PATCH", `/api/invoices/${draft.id}`, {})).status).toBe(400);
    await call(world, a, "PATCH", `/api/invoices/${draft.id}`, { notes: "Yana", status: "PAID", paidMinor: "500000", companyId: "company_x" });
    expect(world.invoice(draft.id)).toMatchObject({ status: "DRAFT", paidMinor: 0n, companyId: a.companyId });

    expect((await call(world, a, "POST", `/api/invoices/${draft.id}/send`)).status).toBe(200);
    const locked = await call(world, a, "PATCH", `/api/invoices/${draft.id}`, { notes: "Yangi" });
    expect(locked.status).toBe(409);
    expect(await errorOf(locked)).toMatchObject({ code: "INVOICE_LOCKED", status: "SENT" });
  });

  it("sends a DRAFT: the invoice becomes SENT and its orders INVOICED, once", async () => {
    const { world, a } = await two();
    const order = world.addOrder(a);
    const draft = await invoiceOf(await call(world, a, "POST", "/api/invoices", body(a, { items: [{ kind: "order", orderId: order.id }] })));
    const sent = await call(world, a, "POST", `/api/invoices/${draft.id}/send`);
    expect(sent.status).toBe(200);
    expect(await invoiceOf(sent)).toMatchObject({ status: "SENT", sentAt: expect.any(String) });
    expect(world.orderStatus(order.id)).toBe("INVOICED");
    const again = await call(world, a, "POST", `/api/invoices/${draft.id}/send`);
    expect(again.status).toBe(409);
    expect((await errorOf(again)).code).toBe("INVOICE_NOT_DRAFT");
    expect(world.audit.map((entry) => entry.action).filter((action) => action.startsWith("invoice."))).toEqual(["invoice.create", "invoice.send"]);
  });

  it("refuses to send when an order is no longer DELIVERED", async () => {
    const { world, a } = await two();
    const order = world.addOrder(a);
    const draft = await invoiceOf(await call(world, a, "POST", "/api/invoices", body(a, { items: [{ kind: "order", orderId: order.id }] })));
    world.setOrderStatus(order.id, "CANCELLED");
    const response = await call(world, a, "POST", `/api/invoices/${draft.id}/send`);
    expect(response.status).toBe(409);
    expect(await errorOf(response)).toMatchObject({ code: "ORDER_NOT_DELIVERED", orderId: order.id, status: "CANCELLED" });
    expect(world.invoice(draft.id).status).toBe("DRAFT");
  });

  it("voids a sent invoice with a reason: balance 0, orders back to DELIVERED, reason in the audit row", async () => {
    const { world, a } = await two();
    const order = world.addOrder(a);
    const draft = await invoiceOf(await call(world, a, "POST", "/api/invoices", body(a, { items: [{ kind: "order", orderId: order.id }] })));
    await call(world, a, "POST", `/api/invoices/${draft.id}/send`);
    const response = await call(world, a, "POST", `/api/invoices/${draft.id}/void`, { reason: "Noto'g'ri summa" });
    expect(response.status).toBe(200);
    expect(await invoiceOf(response)).toMatchObject({ status: "VOID", balanceMinor: "0", voidedAt: expect.any(String) });
    expect(world.orderStatus(order.id)).toBe("DELIVERED");
    expect(world.audit.find((entry) => entry.action === "invoice.void")).toMatchObject({ companyId: a.companyId, actorId: a.ownerId, after: { reason: "Noto'g'ri summa" } });
    const twice = await call(world, a, "POST", `/api/invoices/${draft.id}/void`, { reason: "Yana" });
    expect(twice.status).toBe(409);
    expect((await errorOf(twice)).code).toBe("INVOICE_NOT_VOIDABLE");
  });

  it.each([[{}], [{ reason: "" }], [{ reason: "x".repeat(301) }], [{ reason: "Xato", status: "VOID" }]])("rejects the void body %j", async (voidBody) => {
    const { world, a } = await two();
    const draft = await draftFor(world, a);
    expect((await call(world, a, "POST", `/api/invoices/${draft.id}/void`, voidBody)).status).toBe(400);
    expect(world.invoice(draft.id).status).toBe("DRAFT");
  });

  it("refuses to void an invoice with an active payment, or one that is already PAID", async () => {
    const { world, a } = await two();
    const partial = world.addInvoice(a, { status: "SENT", totalMinor: 1_000_000n });
    expect((await call(world, a, "POST", `/api/invoices/${partial.id}/payments`, { amountMinor: "100000", currency: "UZS", method: "CASH" })).status).toBe(201);
    const blocked = await call(world, a, "POST", `/api/invoices/${partial.id}/void`, { reason: "Xato" });
    expect(blocked.status).toBe(409);
    expect((await errorOf(blocked)).code).toBe("HAS_ACTIVE_PAYMENTS");

    const full = world.addInvoice(a, { status: "SENT", totalMinor: 200_000n });
    await call(world, a, "POST", `/api/invoices/${full.id}/payments`, { amountMinor: "200000", currency: "UZS", method: "TRANSFER" });
    const paid = await call(world, a, "POST", `/api/invoices/${full.id}/void`, { reason: "Xato" });
    expect(paid.status).toBe(409);
    expect(await errorOf(paid)).toMatchObject({ code: "INVOICE_NOT_VOIDABLE", status: "PAID" });
  });
});

describe("invoice PDF", () => {
  it("returns a draft PDF as an attachment for any status, including VOID", async () => {
    const { world, a } = await two();
    const draft = await draftFor(world, a);
    const response = await call(world, a, "GET", `/api/invoices/${draft.id}/pdf`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toBe(`attachment; filename="invoice-${draft.number}.pdf"`);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    expect((await PDFDocument.load(bytes)).getTitle()).toBe(`Invoice ${draft.number} draft`);

    await call(world, a, "POST", `/api/invoices/${draft.id}/void`, { reason: "Xato" });
    expect((await call(world, a, "GET", `/api/invoices/${draft.id}/pdf?lang=ru`)).status).toBe(200);
    expect((await call(world, a, "GET", `/api/invoices/${draft.id}/pdf?lang=zz`)).status).toBe(200);
  });

  it("answers 404 for an unknown invoice", async () => {
    const { world, a } = await two();
    expect((await call(world, a, "GET", "/api/invoices/invoice_missing/pdf")).status).toBe(404);
  });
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

    const toPatch = await draftFor(world, a);
    const toSend = await draftFor(world, a);
    const toVoid = await draftFor(world, a);
    const orderForCreate = world.addOrder(a);
    const as = (method: string, path: string, requestBody?: unknown) => world.call(method, path, { cookie, ...(requestBody === undefined ? {} : { body: requestBody }) });

    expect((await as("GET", "/api/invoices")).status, "list").toBe(view ? 200 : 403);
    expect((await as("GET", `/api/invoices/${toPatch.id}`)).status, "get").toBe(view ? 200 : 403);
    expect((await as("GET", `/api/invoices/${toPatch.id}/pdf`)).status, "pdf").toBe(view ? 200 : 403);
    expect((await as("POST", "/api/invoices", body(a, { items: [{ kind: "order", orderId: orderForCreate.id }] }))).status, "create").toBe(edit ? 201 : 403);
    expect((await as("PATCH", `/api/invoices/${toPatch.id}`, { notes: "x" })).status, "update").toBe(edit ? 200 : 403);
    expect((await as("POST", `/api/invoices/${toSend.id}/send`)).status, "send").toBe(edit ? 200 : 403);
    expect((await as("POST", `/api/invoices/${toVoid.id}/void`, { reason: "Xato" })).status, "void").toBe(remove ? 200 : 403);
  });

  it("answers 401 to anonymous callers on every invoice route", async () => {
    const { world, a } = await two();
    const draft = await draftFor(world, a);
    const anonymous = [
      world.call("GET", "/api/invoices"), world.call("POST", "/api/invoices", { body: body(a) }), world.call("GET", `/api/invoices/${draft.id}`),
      world.call("PATCH", `/api/invoices/${draft.id}`, { body: { notes: "x" } }), world.call("POST", `/api/invoices/${draft.id}/send`),
      world.call("POST", `/api/invoices/${draft.id}/void`, { body: { reason: "Xato" } }), world.call("GET", `/api/invoices/${draft.id}/pdf`),
    ];
    expect((await Promise.all(anonymous)).map((response) => response.status)).toEqual(Array(7).fill(401));
  });

  it("rejects a foreign origin on writes", async () => {
    const { world, a } = await two();
    const draft = await draftFor(world, a);
    const evil = (method: string, path: string, requestBody?: unknown) => world.call(method, path, { cookie: a.cookie, origin: "https://evil.example", ...(requestBody === undefined ? {} : { body: requestBody }) });
    expect((await evil("POST", "/api/invoices", body(a))).status).toBe(403);
    expect((await evil("PATCH", `/api/invoices/${draft.id}`, { notes: "x" })).status).toBe(403);
    expect((await evil("POST", `/api/invoices/${draft.id}/send`)).status).toBe(403);
    expect((await evil("POST", `/api/invoices/${draft.id}/void`, { reason: "Xato" })).status).toBe(403);
    expect(world.invoice(draft.id).status).toBe("DRAFT");
  });
});

describe("tenant isolation", () => {
  it("company B cannot read or change company A's invoices", async () => {
    const { world, a, b } = await two();
    const draft = await draftFor(world, a);
    const sent = world.addInvoice(a, { status: "SENT" });
    const mine = await draftFor(world, b);

    for (const [method, path, requestBody] of [
      ["GET", `/api/invoices/${draft.id}`, undefined],
      ["PATCH", `/api/invoices/${draft.id}`, { notes: "Hijack" }],
      ["POST", `/api/invoices/${draft.id}/send`, undefined],
      ["POST", `/api/invoices/${draft.id}/void`, { reason: "Hijack" }],
      ["GET", `/api/invoices/${draft.id}/pdf`, undefined],
      ["POST", `/api/invoices/${sent.id}/payments`, { amountMinor: "1000", currency: "UZS", method: "CASH" }],
    ] as const) {
      const response = await call(world, b, method, path, requestBody);
      expect(response.status, `${method} ${path}`).toBe(404);
      expect(await response.json()).toEqual({ error: { code: "NOT_FOUND" } });
    }
    expect((await json<{ items: InvoiceJson[] }>(await call(world, b, "GET", "/api/invoices"))).items.map((item) => item.id)).toEqual([mine.id]);
    expect(world.invoice(draft.id).status).toBe("DRAFT");
    expect(world.invoice(sent.id).paidMinor).toBe(0n);
    expect((await call(world, a, "GET", `/api/invoices/${draft.id}`)).status).toBe(200);
  });

  it("company B cannot bill company A's orders or clients, and the company never comes from the body", async () => {
    const { world, a, b } = await two();
    const order = world.addOrder(a);
    const useOrder = await call(world, b, "POST", "/api/invoices", body(b, { items: [{ kind: "order", orderId: order.id }] }));
    expect(useOrder.status).toBe(404);
    expect((await errorOf(useOrder)).code).toBe("ORDER_NOT_FOUND");
    const useClient = await call(world, b, "POST", "/api/invoices", body(b, { clientId: a.clientId, items: [{ kind: "line", description: "X", quantity: 1, unitPriceMinor: "1000" }] }));
    expect(useClient.status).toBe(404);
    expect((await errorOf(useClient)).code).toBe("CLIENT_NOT_FOUND");
    const smuggle = await call(world, b, "POST", "/api/invoices", body(b, { companyId: a.companyId, items: [{ kind: "line", description: "X", quantity: 1, unitPriceMinor: "1000" }] }));
    expect(smuggle.status).toBe(400);
    expect(world.orderStatus(order.id)).toBe("DELIVERED");
  });
});
