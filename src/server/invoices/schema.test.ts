import { describe, expect, it } from "vitest";
import { ApiError } from "@/server/http";
import {
  createInvoiceSchema,
  parseCalendarDate,
  parseInvoiceListParams,
  toInvoiceFields,
  toInvoicePatch,
  updateInvoiceSchema,
  voidSchema,
} from "./schema";

const line = { kind: "line", description: "Xizmat", quantity: 2, unitPriceMinor: "150000" };
const valid = { clientId: "client_1", currency: "UZS", issueDate: "2026-11-25", items: [line] };
const now = new Date(Date.UTC(2026, 10, 25, 12));

describe("parseCalendarDate", () => {
  it("reads real calendar days as UTC midnight", () => {
    expect(parseCalendarDate("2026-11-25")).toEqual(new Date(Date.UTC(2026, 10, 25)));
    expect(parseCalendarDate("2028-02-29")).toEqual(new Date(Date.UTC(2028, 1, 29)));
  });

  it.each(["2026-02-30", "2026-13-01", "2027-02-29", "26-01-01", "2026-1-1", "2026-11-25T00:00:00Z", "", " 2026-11-25"])(
    "rejects %j",
    (value) => {
      expect(parseCalendarDate(value)).toBeNull();
    },
  );
});

describe("createInvoiceSchema + toInvoiceFields", () => {
  it("turns a minimal body into typed fields with defaults", () => {
    const fields = toInvoiceFields(createInvoiceSchema.parse(valid));
    expect(fields).toEqual({
      clientId: "client_1",
      currency: "UZS",
      issueDate: new Date(Date.UTC(2026, 10, 25)),
      dueDate: null,
      taxRateBps: 0,
      notes: null,
      items: [{ kind: "line", description: "Xizmat", quantity: 2, unitPriceMinor: 150_000n }],
    });
  });

  it("keeps every given field and both item kinds", () => {
    const fields = toInvoiceFields(
      createInvoiceSchema.parse({
        ...valid,
        currency: "USD",
        dueDate: "2026-12-25",
        taxRateBps: 1200,
        notes: "Izoh",
        items: [{ kind: "order", orderId: "order_1" }, line],
      }),
    );
    expect(fields.currency).toBe("USD");
    expect(fields.dueDate).toEqual(new Date(Date.UTC(2026, 11, 25)));
    expect(fields.taxRateBps).toBe(1200);
    expect(fields.notes).toBe("Izoh");
    expect(fields.items).toEqual([
      { kind: "order", orderId: "order_1" },
      { kind: "line", description: "Xizmat", quantity: 2, unitPriceMinor: 150_000n },
    ]);
  });

  it("accepts an explicit null due date and notes", () => {
    const fields = toInvoiceFields(createInvoiceSchema.parse({ ...valid, dueDate: null, notes: null }));
    expect(fields.dueDate).toBeNull();
    expect(fields.notes).toBeNull();
  });

  const bad: Array<[string, unknown]> = [
    ["a missing client", { ...valid, clientId: undefined }],
    ["a malformed client id", { ...valid, clientId: "../x" }],
    ["an unknown currency", { ...valid, currency: "GBP" }],
    ["an impossible issue date", { ...valid, issueDate: "2026-02-30" }],
    ["an impossible due date", { ...valid, dueDate: "2026-13-01" }],
    ["a tax rate above 100%", { ...valid, taxRateBps: 10_001 }],
    ["a negative tax rate", { ...valid, taxRateBps: -1 }],
    ["a fractional tax rate", { ...valid, taxRateBps: 1.5 }],
    ["notes over 1000 characters", { ...valid, notes: "n".repeat(1001) }],
    ["no items", { ...valid, items: [] }],
    ["101 items", { ...valid, items: Array.from({ length: 101 }, () => line) }],
    ["an unknown item kind", { ...valid, items: [{ kind: "gift", orderId: "o" }] }],
    ["a price sent as a number", { ...valid, items: [{ ...line, unitPriceMinor: 150000 }] }],
    ["a negative price", { ...valid, items: [{ ...line, unitPriceMinor: "-5" }] }],
    ["a decimal price", { ...valid, items: [{ ...line, unitPriceMinor: "1.5" }] }],
    ["a 17-digit price", { ...valid, items: [{ ...line, unitPriceMinor: "1".repeat(17) }] }],
    ["quantity 0", { ...valid, items: [{ ...line, quantity: 0 }] }],
    ["a fractional quantity", { ...valid, items: [{ ...line, quantity: 1.5 }] }],
    ["quantity above one million", { ...valid, items: [{ ...line, quantity: 1_000_001 }] }],
    ["an empty description", { ...valid, items: [{ ...line, description: "" }] }],
    ["a 301-character description", { ...valid, items: [{ ...line, description: "d".repeat(301) }] }],
    ["an order item with extra fields", { ...valid, items: [{ kind: "order", orderId: "o1", unitPriceMinor: "1" }] }],
    ["a client-sent status", { ...valid, status: "PAID" }],
    ["a client-sent company id", { ...valid, companyId: "company_b" }],
    ["a client-sent number", { ...valid, number: "INV-1" }],
  ];
  it.each(bad)("rejects %s", (_name, body) => {
    expect(createInvoiceSchema.safeParse(body).success).toBe(false);
  });
});

describe("updateInvoiceSchema + toInvoicePatch", () => {
  it("refuses an empty patch", () => {
    expect(updateInvoiceSchema.safeParse({}).success).toBe(false);
  });

  it("keeps only the keys that were sent", () => {
    expect(toInvoicePatch(updateInvoiceSchema.parse({ notes: "Yangi" }))).toEqual({ notes: "Yangi" });
    expect(toInvoicePatch(updateInvoiceSchema.parse({ taxRateBps: 0 }))).toEqual({ taxRateBps: 0 });
  });

  it("lets null clear the due date and the notes", () => {
    expect(toInvoicePatch(updateInvoiceSchema.parse({ dueDate: null, notes: null }))).toEqual({ dueDate: null, notes: null });
  });

  it("converts dates and items", () => {
    const patch = toInvoicePatch(
      updateInvoiceSchema.parse({ issueDate: "2026-12-01", currency: "EUR", items: [line] }),
    );
    expect(patch).toEqual({
      issueDate: new Date(Date.UTC(2026, 11, 1)),
      currency: "EUR",
      items: [{ kind: "line", description: "Xizmat", quantity: 2, unitPriceMinor: 150_000n }],
    });
  });

  it.each<[string, unknown]>([
    ["empty items", { items: [] }],
    ["a bad date", { issueDate: "nope" }],
    ["a status", { status: "PAID" }],
    ["a company id", { companyId: "company_b" }],
  ])("rejects %s", (_name, body) => {
    expect(updateInvoiceSchema.safeParse(body).success).toBe(false);
  });
});

describe("voidSchema", () => {
  it("needs a reason of 1 to 300 characters and nothing else", () => {
    expect(voidSchema.safeParse({ reason: "Xato" }).success).toBe(true);
    expect(voidSchema.safeParse({}).success).toBe(false);
    expect(voidSchema.safeParse({ reason: "" }).success).toBe(false);
    expect(voidSchema.safeParse({ reason: "r".repeat(301) }).success).toBe(false);
    expect(voidSchema.safeParse({ reason: "Xato", status: "SENT" }).success).toBe(false);
  });
});

describe("parseInvoiceListParams", () => {
  const parse = (query: string) => parseInvoiceListParams(new URLSearchParams(query), now);

  it("has sensible defaults", () => {
    expect(parse("")).toEqual({
      q: null,
      status: null,
      clientId: null,
      from: null,
      to: null,
      overdueOnly: false,
      now,
      limit: 50,
      offset: 0,
    });
  });

  it("reads every filter", () => {
    expect(parse("q=%20alfa%20&status=SENT&clientId=client_1&from=2026-11-01&to=2026-11-30&overdue=1&limit=20&offset=40")).toEqual({
      q: "alfa",
      status: "SENT",
      clientId: "client_1",
      from: new Date(Date.UTC(2026, 10, 1)),
      to: new Date(Date.UTC(2026, 10, 30)),
      overdueOnly: true,
      now,
      limit: 20,
      offset: 40,
    });
  });

  it("treats a blank q as no search", () => {
    expect(parse("q=%20%20").q).toBeNull();
  });

  it.each(["status=DONE", "limit=0", "limit=101", "offset=-1", "from=2026-02-30", "overdue=maybe", "clientId=a%2Fb"])("rejects %s", (query) => {
    expect(() => parse(query)).toThrow();
  });

  it("rejects a period that ends before it starts", () => {
    expect(() => parse("from=2026-11-30&to=2026-11-01")).toThrow(ApiError);
  });
});