import { describe, expect, it } from "vitest";
import { createDomainWorld, json } from "../../../tests/helpers/domain";
import { computeDebt } from "./service";

interface ClientJson {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  tin: string | null;
  country: string;
  isActive: boolean;
  debt: Array<{ currency: string; debtMinor: string }>;
}

async function setup() {
  const dw = createDomainWorld();
  const a = await dw.makeCompany("A", "+998900000001");
  const b = await dw.makeCompany("B", "+998900000002");
  return { dw, a, b };
}

describe("create and validate", () => {
  it("creates a client with normalised fields in the session company", async () => {
    const { dw, a } = await setup();
    const response = await dw.call("POST", "/api/clients", {
      cookie: a.cookie,
      body: { name: "  Namuna MChJ ", phone: "90 123 45 67", email: " INFO@Namuna.TEST ", tin: "abc-123", notes: "" },
    });
    expect(response.status).toBe(201);
    const { client } = await json<{ client: ClientJson }>(response);
    expect(client).toMatchObject({ name: "Namuna MChJ", phone: "+998901234567", email: "info@namuna.test", tin: "ABC-123", country: "UZ", isActive: true, debt: [] });
    const list = await json<{ items: ClientJson[]; total: number }>(await dw.call("GET", "/api/clients", { cookie: a.cookie }));
    expect(list.total).toBe(1);
  });

  it.each([
    [{ name: "x" }],
    [{ name: "Valid Name", phone: "nope" }],
    [{ name: "Valid Name", email: "bad" }],
    [{ name: "Valid Name", country: "UZB" }],
    [{ name: "Valid Name", companyId: "company_other" }],
    [{}],
  ])("rejects the invalid body %j", async (body) => {
    const { dw, a } = await setup();
    const response = await dw.call("POST", "/api/clients", { cookie: a.cookie, body });
    expect(response.status).toBe(400);
  });

  it("names the failing field in validation errors", async () => {
    const { dw, a } = await setup();
    const response = await dw.call("POST", "/api/clients", { cookie: a.cookie, body: { name: "Valid Name", phone: "nope" } });
    const body = await json<{ error: { code: string; issues: Array<{ path: string; message: string }> } }>(response);
    expect(body.error.code).toBe("VALIDATION_FAILED");
    expect(body.error.issues).toEqual([{ path: "phone", message: "INVALID_PHONE" }]);
  });

  it("keeps TIN unique per company, not across companies", async () => {
    const { dw, a, b } = await setup();
    const create = (cookie: string) => dw.call("POST", "/api/clients", { cookie, body: { name: "Some Client", tin: "123456789" } });
    expect((await create(a.cookie)).status).toBe(201);
    const duplicate = await create(a.cookie);
    expect(duplicate.status).toBe(409);
    expect((await json<{ error: { code: string } }>(duplicate)).error.code).toBe("TIN_IN_USE");
    expect((await create(b.cookie)).status).toBe(201);
  });
});

describe("list, search, archive", () => {
  it("searches by name, legal name, TIN and phone and filters archived", async () => {
    const { dw, a } = await setup();
    dw.addClient(a.companyId, "Alpha Trans", { legalName: "Alpha Logistics LLC", tin: "111111111" });
    dw.addClient(a.companyId, "Beta Cargo", { phone: "+998907777777" });
    const gone = dw.addClient(a.companyId, "Gamma Old", { isActive: false });
    const names = async (query: string): Promise<string[]> =>
      (await json<{ items: ClientJson[] }>(await dw.call("GET", `/api/clients${query}`, { cookie: a.cookie }))).items.map((c) => c.name);
    expect(await names("")).toEqual(["Alpha Trans", "Beta Cargo"]);
    expect(await names("?q=logistics")).toEqual(["Alpha Trans"]);
    expect(await names("?q=111111")).toEqual(["Alpha Trans"]);
    expect(await names("?q=7777")).toEqual(["Beta Cargo"]);
    expect(await names("?status=archived")).toEqual(["Gamma Old"]);
    expect(await names("?status=all")).toHaveLength(3);
    const restore = await dw.call("PATCH", `/api/clients/${gone.id}`, { cookie: a.cookie, body: { isActive: true } });
    expect(restore.status).toBe(200);
    expect(await names("")).toHaveLength(3);
  });

  it("updates only the given fields and clears a field with an empty string", async () => {
    const { dw, a } = await setup();
    const client = dw.addClient(a.companyId, "Alpha Trans", { city: "Toshkent", notes: "old" });
    const response = await dw.call("PATCH", `/api/clients/${client.id}`, { cookie: a.cookie, body: { notes: "", name: "Alpha Plus" } });
    expect(response.status).toBe(200);
    const detail = await json<{ client: ClientJson & { city: string | null; notes: string | null } }>(await dw.call("GET", `/api/clients/${client.id}`, { cookie: a.cookie }));
    expect(detail.client).toMatchObject({ name: "Alpha Plus", city: "Toshkent", notes: null });
    expect((await dw.call("PATCH", `/api/clients/${client.id}`, { cookie: a.cookie, body: {} })).status).toBe(400);
  });
});

describe("debt per currency", () => {
  it("sums issued invoices minus payments, per currency, ignoring drafts and voided invoices", async () => {
    const { dw, a } = await setup();
    const client = dw.addClient(a.companyId, "Debtor");
    const clean = dw.addClient(a.companyId, "Clean");
    const row = (currency: "UZS" | "USD" | "EUR", status: "DRAFT" | "SENT" | "PARTIAL" | "PAID" | "VOID", totalMinor: bigint, paidMinor: bigint) =>
      dw.addInvoice(a.companyId, client.id, { currency, status, totalMinor, paidMinor });
    row("UZS", "SENT", 500_000n, 200_000n);
    row("UZS", "PARTIAL", 300_000n, 0n);
    row("UZS", "PAID", 100_000n, 100_000n);
    row("USD", "SENT", 1_000n, 250n);
    row("UZS", "DRAFT", 9_999n, 0n);
    row("EUR", "VOID", 7_777n, 0n);
    row("EUR", "PAID", 500n, 500n);

    const list = await json<{ items: ClientJson[] }>(await dw.call("GET", "/api/clients", { cookie: a.cookie }));
    expect(list.items.find((c) => c.id === client.id)?.debt).toEqual([
      { currency: "UZS", debtMinor: "600000" },
      { currency: "USD", debtMinor: "750" },
    ]);
    expect(list.items.find((c) => c.id === clean.id)?.debt).toEqual([]);

    const detail = await json<{ client: ClientJson }>(await dw.call("GET", `/api/clients/${client.id}`, { cookie: a.cookie }));
    expect(detail.client.debt).toEqual([
      { currency: "UZS", debtMinor: "600000" },
      { currency: "USD", debtMinor: "750" },
    ]);
  });

  it("shows an overpayment as a negative balance and never mixes clients", () => {
    const base = { status: "SENT" as const, currency: "UZS" as const };
    const result = computeDebt([
      { ...base, clientId: "c1", totalMinor: 100n, paidMinor: 150n },
      { ...base, clientId: "c2", totalMinor: 400n, paidMinor: 100n },
      { ...base, clientId: "c2", currency: "USD", totalMinor: 40n, paidMinor: 0n },
    ]);
    expect(result.get("c1")).toEqual([{ currency: "UZS", debtMinor: -50n }]);
    expect(result.get("c2")).toEqual([
      { currency: "UZS", debtMinor: 300n },
      { currency: "USD", debtMinor: 40n },
    ]);
  });

  it("omits fully paid balances and keeps the currency order", () => {
    const result = computeDebt([
      { clientId: "c1", currency: "RUB", status: "SENT", totalMinor: 10n, paidMinor: 0n },
      { clientId: "c1", currency: "UZS", status: "SENT", totalMinor: 10n, paidMinor: 0n },
      { clientId: "c1", currency: "EUR", status: "PAID", totalMinor: 10n, paidMinor: 10n },
    ]);
    expect(result.get("c1")?.map((line) => line.currency)).toEqual(["UZS", "RUB"]);
  });
});

describe("order history", () => {
  it("returns the client's orders newest first with the total", async () => {
    const { dw, a } = await setup();
    const client = dw.addClient(a.companyId, "With Orders");
    const other = dw.addClient(a.companyId, "Other");
    dw.addOrder(a.companyId, client.id, "2026-000001");
    dw.addOrder(a.companyId, client.id, "2026-000002");
    dw.addOrder(a.companyId, other.id, "2026-000003");
    const detail = await json<{ orders: { items: Array<{ number: string; priceMinor: string; currency: string }>; total: number } }>(
      await dw.call("GET", `/api/clients/${client.id}`, { cookie: a.cookie }),
    );
    expect(detail.orders.total).toBe(2);
    expect(detail.orders.items.map((o) => o.number)).toEqual(["2026-000002", "2026-000001"]);
    expect(detail.orders.items[0]).toMatchObject({ priceMinor: "1500000", currency: "UZS" });
  });
});

describe("tenant isolation", () => {
  it("returns 404 for another company's client on read, update and delete, and hides it from lists", async () => {
    const { dw, a, b } = await setup();
    const client = dw.addClient(a.companyId, "Company A Client");
    dw.addInvoice(a.companyId, client.id, { currency: "UZS", status: "SENT", totalMinor: 1_000n, paidMinor: 0n });
    for (const [method, body] of [["GET", undefined], ["PATCH", { name: "Hijacked" }], ["DELETE", undefined]] as const) {
      const response = await dw.call(method, `/api/clients/${client.id}`, { cookie: b.cookie, body });
      expect(response.status, method).toBe(404);
    }
    const list = await json<{ items: ClientJson[]; total: number }>(await dw.call("GET", "/api/clients?status=all", { cookie: b.cookie }));
    expect(list).toEqual({ items: [], total: 0 });
    const own = await json<{ client: ClientJson }>(await dw.call("GET", `/api/clients/${client.id}`, { cookie: a.cookie }));
    expect(own.client).toMatchObject({ name: "Company A Client", debt: [{ currency: "UZS", debtMinor: "1000" }] });
  });

  it("creates clients only in the session company, whatever the body says", async () => {
    const { dw, a, b } = await setup();
    const rejected = await dw.call("POST", "/api/clients", { cookie: a.cookie, body: { name: "Smuggled", companyId: b.companyId } });
    expect(rejected.status).toBe(400);
    await dw.call("POST", "/api/clients", { cookie: a.cookie, body: { name: "Legit Client" } });
    const forB = await json<{ total: number }>(await dw.call("GET", "/api/clients", { cookie: b.cookie }));
    expect(forB.total).toBe(0);
  });
});

describe("delete", () => {
  it("deletes an unused client, refuses one that is referenced and reports unknown ids", async () => {
    const { dw, a } = await setup();
    const unused = dw.addClient(a.companyId, "Unused One");
    const used = dw.addClient(a.companyId, "Used One");
    dw.markInUse(used.id);
    expect((await dw.call("DELETE", `/api/clients/${unused.id}`, { cookie: a.cookie })).status).toBe(200);
    expect((await dw.call("GET", `/api/clients/${unused.id}`, { cookie: a.cookie })).status).toBe(404);
    const refused = await dw.call("DELETE", `/api/clients/${used.id}`, { cookie: a.cookie });
    expect(refused.status).toBe(409);
    expect((await json<{ error: { code: string } }>(refused)).error.code).toBe("IN_USE");
    expect((await dw.call("GET", "/api/clients/does_not_exist", { cookie: a.cookie })).status).toBe(404);
    expect((await dw.call("GET", "/api/clients/not%20valid", { cookie: a.cookie })).status).toBe(404);
  });
});