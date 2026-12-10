import { describe, expect, it } from "vitest";
import {
  buildInvoiceBody, buildPaymentBody, canRecordPayment, canSendInvoice, canVoidInvoice, emptyLine, formatAmount, formatBps, invoiceTone, isDay,
  parseTaxPercent, previewTotals, type InvoiceFormInput, type PaymentFormInput,
} from "./finance-ui";
import { financeErrorText, financeMessages } from "./i18n/finance-messages";

const flat = (text: string): string => text.replace(/\s/g, " ");

const form = (overrides: Partial<InvoiceFormInput> = {}): InvoiceFormInput => ({
  clientId: "client_1", currency: "UZS", issueDate: "2026-11-25", dueDate: "2026-12-25", taxPercent: "12", notes: "", orderIds: ["order_1"], lines: [emptyLine()], ...overrides,
});
const payment = (overrides: Partial<PaymentFormInput> = {}): PaymentFormInput => ({
  amount: "400 000", currency: "UZS", method: "TRANSFER", paidAt: "", reference: "", notes: "", ...overrides,
});

describe("status helpers", () => {
  it("marks void and overdue invoices as danger and everything else as muted", () => {
    expect(invoiceTone("VOID", false)).toBe("danger");
    expect(invoiceTone("SENT", true)).toBe("danger");
    expect(invoiceTone("SENT", false)).toBe("muted");
    expect(invoiceTone("PAID", false)).toBe("muted");
  });

  it("offers send, void and payment only where the server allows them", () => {
    expect(canSendInvoice("DRAFT")).toBe(true);
    expect(["SENT", "PARTIAL", "PAID", "VOID"].some((status) => canSendInvoice(status as "SENT"))).toBe(false);
    expect(["DRAFT", "SENT", "PARTIAL"].every((status) => canVoidInvoice(status as "DRAFT"))).toBe(true);
    expect(canVoidInvoice("PAID")).toBe(false);
    expect(canVoidInvoice("VOID")).toBe(false);
    expect(canRecordPayment("SENT")).toBe(true);
    expect(canRecordPayment("PARTIAL")).toBe(true);
    expect(["DRAFT", "PAID", "VOID"].some((status) => canRecordPayment(status as "DRAFT"))).toBe(false);
  });
});

describe("formatAmount", () => {
  it("groups digits by locale and appends the currency code", () => {
    expect(flat(formatAmount("150000000", "UZS", "uz"))).toBe("1 500 000 UZS");
    expect(formatAmount("12345", "USD", "en")).toBe("123.45 USD");
  });

  it("shows an unreadable value as it came instead of throwing", () => {
    expect(formatAmount("abc", "UZS", "uz")).toBe("abc UZS");
  });
});

describe("tax percent", () => {
  it("reads whole and two-decimal percentages as basis points", () => {
    expect(parseTaxPercent("")).toBe(0);
    expect(parseTaxPercent("0")).toBe(0);
    expect(parseTaxPercent("12")).toBe(1200);
    expect(parseTaxPercent(" 12,5 ")).toBe(1250);
    expect(parseTaxPercent("12.05")).toBe(1205);
    expect(parseTaxPercent("100")).toBe(10_000);
  });

  it.each(["101", "100.01", "12.345", "-1", "abc", "1e2", "12%"])("refuses %s", (text) => {
    expect(parseTaxPercent(text)).toBeNull();
  });

  it("prints basis points back as a percentage", () => {
    expect(formatBps(0)).toBe("0%");
    expect(formatBps(1200)).toBe("12%");
    expect(formatBps(1250)).toBe("12.5%");
    expect(formatBps(5)).toBe("0.05%");
  });
});

describe("isDay", () => {
  it("accepts real calendar days only", () => {
    expect(isDay("2026-11-25")).toBe(true);
    expect(isDay("2028-02-29")).toBe(true);
    for (const bad of ["", "2026-02-30", "2026-13-01", "25.11.2026", "2026-1-5", "2026-11-25T00:00:00Z"]) expect(isDay(bad), bad).toBe(false);
  });
});

describe("previewTotals", () => {
  it("adds order prices and priced lines, then tax with the same rounding as the server", () => {
    const preview = previewTotals({
      orders: [{ id: "o1", number: "1", priceMinor: "500000" }],
      lines: [{ description: "Ombor", quantity: "2", unitPrice: "1000" }],
      taxRateBps: 1200,
      currency: "UZS",
    });
    expect(preview).toEqual({ subtotalMinor: 700_000n, taxMinor: 84_000n, totalMinor: 784_000n, invalidLines: 0 });
  });

  it("ignores blank lines, counts half-filled ones and keeps working in bigint beyond 2^53", () => {
    const preview = previewTotals({
      orders: [{ id: "o1", number: "1", priceMinor: "9007199254740993" }],
      lines: [emptyLine(), { description: "x", quantity: "0", unitPrice: "5" }, { description: "", quantity: "1", unitPrice: "5" }],
      taxRateBps: 0,
      currency: "UZS",
    });
    expect(preview).toEqual({ subtotalMinor: 9_007_199_254_740_993n, taxMinor: 0n, totalMinor: 9_007_199_254_740_993n, invalidLines: 2 });
  });
});

describe("buildInvoiceBody", () => {
  it("builds the create body with order items, priced lines, tax and trimmed notes", () => {
    const result = buildInvoiceBody(form({ notes: "  izoh  ", lines: [{ description: " Ombor ", quantity: "2", unitPrice: "1 000,50" }] }));
    expect(result).toEqual({
      ok: true,
      body: {
        clientId: "client_1", currency: "UZS", issueDate: "2026-11-25", dueDate: "2026-12-25", taxRateBps: 1200, notes: "izoh",
        items: [{ kind: "order", orderId: "order_1" }, { kind: "line", description: "Ombor", quantity: 2, unitPriceMinor: "100050" }],
      },
    });
  });

  it("leaves out an empty due date and empty notes, and never sends companyId or totals", () => {
    const result = buildInvoiceBody(form({ dueDate: "" }));
    if (!result.ok) throw new Error("expected ok");
    expect(Object.keys(result.body).sort()).toEqual(["clientId", "currency", "issueDate", "items", "taxRateBps"]);
  });

  it.each([
    ["no client", { clientId: "" }, "CLIENT_REQUIRED"],
    ["no issue date", { issueDate: " " }, "ISSUE_DATE_REQUIRED"],
    ["an impossible issue date", { issueDate: "2026-02-30" }, "DATE_INVALID"],
    ["an impossible due date", { dueDate: "2026-13-01" }, "DATE_INVALID"],
    ["a due date before the issue date", { dueDate: "2026-11-01" }, "DUE_BEFORE_ISSUE"],
    ["a tax rate above 100", { taxPercent: "101" }, "TAX_INVALID"],
    ["a half-filled line", { lines: [{ description: "Ombor", quantity: "1", unitPrice: "" }] }, "LINE_INVALID"],
    ["a decimal quantity", { lines: [{ description: "Ombor", quantity: "1.5", unitPrice: "10" }] }, "LINE_INVALID"],
    ["a zero price", { lines: [{ description: "Ombor", quantity: "1", unitPrice: "0" }] }, "LINE_INVALID"],
    ["nothing to bill", { orderIds: [], lines: [emptyLine()] }, "NO_ITEMS"],
  ] as const)("refuses %s", (_name, overrides, error) => {
    expect(buildInvoiceBody(form(overrides))).toEqual({ ok: false, error });
  });

  it("sends only orders when the lines are blank", () => {
    const result = buildInvoiceBody(form({ lines: [emptyLine(), emptyLine()] }));
    if (!result.ok) throw new Error("expected ok");
    expect(result.body.items).toEqual([{ kind: "order", orderId: "order_1" }]);
  });
});

describe("buildPaymentBody", () => {
  it("sends the amount as a decimal string of minor units and leaves out empty optional fields", () => {
    expect(buildPaymentBody(payment())).toEqual({ ok: true, body: { amountMinor: "40000000", currency: "UZS", method: "TRANSFER" } });
    expect(buildPaymentBody(payment({ paidAt: "2026-11-20", reference: " TR-1 ", notes: " izoh " }))).toEqual({
      ok: true,
      body: { amountMinor: "40000000", currency: "UZS", method: "TRANSFER", paidAt: "2026-11-20", reference: "TR-1", notes: "izoh" },
    });
  });

  it.each([["0"], ["-5"], ["abc"], [""], ["12.3456"]])("refuses the amount %j", (amount) => {
    expect(buildPaymentBody(payment({ amount }))).toEqual({ ok: false, error: "AMOUNT_INVALID" });
  });

  it("refuses a date it cannot read", () => {
    expect(buildPaymentBody(payment({ paidAt: "20.11.2026" }))).toEqual({ ok: false, error: "DATE_INVALID" });
  });
});

describe("finance messages", () => {
  const LOCALES = ["uz", "ru", "en"] as const;

  it("has the same keys in uz, ru and en and no empty text", () => {
    const keys = Object.keys(financeMessages.uz).sort();
    for (const locale of LOCALES) {
      expect(Object.keys(financeMessages[locale]).sort(), locale).toEqual(keys);
      for (const [key, value] of Object.entries(financeMessages[locale])) expect(value.trim(), `${locale} ${key}`).not.toBe("");
    }
  });

  it("keeps the same placeholders in every language", () => {
    const placeholders = (text: string): string[] => [...text.matchAll(/\{[a-z]+\}/g)].map((match) => match[0]).sort();
    for (const key of Object.keys(financeMessages.uz) as Array<keyof (typeof financeMessages)["uz"]>) {
      for (const locale of ["ru", "en"] as const) expect(placeholders(financeMessages[locale][key]), `${locale} ${key}`).toEqual(placeholders(financeMessages.uz[key]));
    }
  });

  it("covers every invoice status, payment method, form error and the service error codes the pages can meet", () => {
    const m = financeMessages.uz;
    for (const status of ["DRAFT", "SENT", "PARTIAL", "PAID", "VOID"]) expect(`invoices.status.${status}` in m, status).toBe(true);
    for (const method of ["CASH", "TRANSFER", "CARD", "OTHER"]) expect(`payments.method.${method}` in m, method).toBe(true);
    for (const error of ["CLIENT_REQUIRED", "ISSUE_DATE_REQUIRED", "DATE_INVALID", "DUE_BEFORE_ISSUE", "TAX_INVALID", "LINE_INVALID", "NO_ITEMS", "AMOUNT_INVALID", "REASON_REQUIRED"]) {
      expect(`finance.form.error.${error}` in m, error).toBe(true);
    }
    for (const code of [
      "ORDER_NOT_DELIVERED", "ORDER_ALREADY_INVOICED", "ORDER_CLIENT_MISMATCH", "CURRENCY_MISMATCH", "EXCHANGE_RATE_MISSING", "INVOICE_LOCKED", "INVOICE_NOT_DRAFT",
      "INVOICE_NOT_VOIDABLE", "HAS_ACTIVE_PAYMENTS", "INVOICE_NOT_PAYABLE", "OVERPAYMENT", "PAYMENT_ALREADY_VOID", "ORDER_STATUS_MISMATCH", "VALIDATION_FAILED", "NOT_FOUND", "FORBIDDEN",
    ]) {
      expect(`finance.error.${code}` in m, code).toBe(true);
    }
  });

  it("turns API error codes into text and falls back to the generic message", () => {
    for (const locale of LOCALES) {
      const m = financeMessages[locale];
      expect(financeErrorText(m, "OVERPAYMENT")).toBe(m["finance.error.OVERPAYMENT"]);
      expect(financeErrorText(m, "SOMETHING_NEW")).toBe(m["finance.error.generic"]);
      expect(financeErrorText(m, null)).toBe(m["finance.error.generic"]);
    }
  });
});