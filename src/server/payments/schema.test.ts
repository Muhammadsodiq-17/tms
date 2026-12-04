import { describe, expect, it } from "vitest";
import { ApiError } from "@/server/http";
import {
  parsePaidAt,
  parsePaymentListParams,
  parsePaymentTotalsParams,
  recordPaymentSchema,
  toRecordPaymentInput,
  voidPaymentSchema,
} from "./schema";

const now = new Date(Date.UTC(2026, 10, 25, 12));
const valid = { amountMinor: "250000", currency: "UZS", method: "TRANSFER" };

describe("parsePaidAt", () => {
  it("reads a calendar day as UTC midnight and a UTC instant as itself", () => {
    expect(parsePaidAt("2026-11-25")).toEqual(new Date(Date.UTC(2026, 10, 25)));
    expect(parsePaidAt("2026-11-25T09:30Z")).toEqual(new Date(Date.UTC(2026, 10, 25, 9, 30)));
    expect(parsePaidAt("2026-11-25T09:30:15Z")).toEqual(new Date(Date.UTC(2026, 10, 25, 9, 30, 15)));
    expect(parsePaidAt("2026-11-25T09:30:15.123Z")).toEqual(new Date(Date.UTC(2026, 10, 25, 9, 30, 15, 123)));
  });

  it.each([
    "2026-02-30",
    "2026-02-30T10:00:00Z",
    "2026-11-25T24:00:00Z",
    "2026-11-25T10:60:00Z",
    "2026-11-25T09:30:00+05:00",
    "2026-11-25T09:30:00",
    "25.11.2026",
    "",
    "now",
  ])("rejects %j", (value) => {
    expect(parsePaidAt(value)).toBeNull();
  });
});

describe("recordPaymentSchema + toRecordPaymentInput", () => {
  it("converts a minimal body and defaults paidAt to now", () => {
    expect(toRecordPaymentInput(recordPaymentSchema.parse(valid), now)).toEqual({
      amountMinor: 250_000n,
      currency: "UZS",
      method: "TRANSFER",
      paidAt: now,
      reference: null,
      notes: null,
    });
  });

  it("keeps every given field", () => {
    const input = toRecordPaymentInput(
      recordPaymentSchema.parse({ ...valid, currency: "USD", method: "CASH", paidAt: "2026-11-20", reference: "TR-7", notes: "Izoh" }),
      now,
    );
    expect(input).toEqual({
      amountMinor: 250_000n,
      currency: "USD",
      method: "CASH",
      paidAt: new Date(Date.UTC(2026, 10, 20)),
      reference: "TR-7",
      notes: "Izoh",
    });
  });

  it("accepts explicit null reference and notes", () => {
    const input = toRecordPaymentInput(recordPaymentSchema.parse({ ...valid, reference: null, notes: null }), now);
    expect(input.reference).toBeNull();
    expect(input.notes).toBeNull();
  });

  const bad: Array<[string, unknown]> = [
    ["a missing amount", { ...valid, amountMinor: undefined }],
    ["an amount sent as a number", { ...valid, amountMinor: 250000 }],
    ["a negative amount", { ...valid, amountMinor: "-1" }],
    ["a decimal amount", { ...valid, amountMinor: "10.5" }],
    ["a 17-digit amount", { ...valid, amountMinor: "1".repeat(17) }],
    ["a missing currency", { ...valid, currency: undefined }],
    ["an unknown currency", { ...valid, currency: "GBP" }],
    ["a missing method", { ...valid, method: undefined }],
    ["an unknown method", { ...valid, method: "CRYPTO" }],
    ["an impossible paidAt", { ...valid, paidAt: "2026-02-30" }],
    ["a paidAt with an offset", { ...valid, paidAt: "2026-11-25T09:30:00+05:00" }],
    ["a reference over 100 characters", { ...valid, reference: "r".repeat(101) }],
    ["notes over 500 characters", { ...valid, notes: "n".repeat(501) }],
    ["a client-sent applied amount", { ...valid, appliedMinor: "999999" }],
    ["a client-sent exchange rate", { ...valid, exchangeRateScaled: "1000000" }],
    ["a client-sent invoice id", { ...valid, invoiceId: "invoice_b" }],
    ["a client-sent company id", { ...valid, companyId: "company_b" }],
    ["a client-sent recorder", { ...valid, recordedById: "user_x" }],
    ["a client-sent void flag", { ...valid, voidedAt: "2026-11-25" }],
  ];
  it.each(bad)("rejects %s", (_name, body) => {
    expect(recordPaymentSchema.safeParse(body).success).toBe(false);
  });
});

describe("voidPaymentSchema", () => {
  it("needs a reason of 1 to 300 characters and nothing else", () => {
    expect(voidPaymentSchema.safeParse({ reason: "Xato summa" }).success).toBe(true);
    expect(voidPaymentSchema.safeParse({}).success).toBe(false);
    expect(voidPaymentSchema.safeParse({ reason: "" }).success).toBe(false);
    expect(voidPaymentSchema.safeParse({ reason: "r".repeat(301) }).success).toBe(false);
    expect(voidPaymentSchema.safeParse({ reason: "Xato", voidedAt: "2026-11-25" }).success).toBe(false);
  });
});

describe("parsePaymentListParams", () => {
  const parse = (query: string) => parsePaymentListParams(new URLSearchParams(query));

  it("has sensible defaults and hides voided payments", () => {
    expect(parse("")).toEqual({ invoiceId: null, clientId: null, from: null, to: null, includeVoided: false, limit: 50, offset: 0 });
  });

  it("reads every filter and makes `to` a whole day", () => {
    expect(parse("invoiceId=invoice_1&clientId=client_1&from=2026-11-01&to=2026-11-30&includeVoided=1&limit=20&offset=40")).toEqual({
      invoiceId: "invoice_1",
      clientId: "client_1",
      from: new Date(Date.UTC(2026, 10, 1)),
      to: new Date(Date.UTC(2026, 10, 30, 23, 59, 59, 999)),
      includeVoided: true,
      limit: 20,
      offset: 40,
    });
  });

  it.each(["limit=0", "limit=101", "offset=-1", "from=2026-02-30", "includeVoided=maybe", "invoiceId=a%2Fb"])("rejects %s", (query) => {
    expect(() => parse(query)).toThrow();
  });

  it("rejects a period that ends before it starts", () => {
    expect(() => parse("from=2026-11-30&to=2026-11-01")).toThrow(ApiError);
  });
});

describe("parsePaymentTotalsParams", () => {
  const parse = (query: string) => parsePaymentTotalsParams(new URLSearchParams(query), now);

  it("defaults to the current UTC month", () => {
    expect(parse("")).toEqual({
      from: new Date(Date.UTC(2026, 10, 1)),
      to: new Date(Date.UTC(2026, 10, 30, 23, 59, 59, 999)),
      clientId: null,
    });
  });

  it("reads a period and a client, and makes `to` a whole day", () => {
    expect(parse("from=2026-01-01&to=2026-03-31&clientId=client_1")).toEqual({
      from: new Date(Date.UTC(2026, 0, 1)),
      to: new Date(Date.UTC(2026, 2, 31, 23, 59, 59, 999)),
      clientId: "client_1",
    });
  });

  it("accepts a period of exactly 366 days", () => {
    expect(() => parse("from=2028-01-01&to=2028-12-31")).not.toThrow();
  });

  it.each([
    ["only from", "from=2026-11-01"],
    ["only to", "to=2026-11-30"],
    ["a reversed period", "from=2026-11-30&to=2026-11-01"],
    ["a period over 366 days", "from=2026-01-01&to=2027-01-02"],
    ["an impossible date", "from=2026-02-30&to=2026-03-01"],
    ["a malformed client id", "clientId=a%2Fb"],
  ])("rejects %s", (_name, query) => {
    expect(() => parse(query)).toThrow();
  });
});