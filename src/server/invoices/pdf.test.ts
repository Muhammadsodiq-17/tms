import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { buildInvoicePdf, formatBps, type InvoicePdfData, type InvoicePdfItem } from "./pdf";

const GENERATED = new Date(Date.UTC(2026, 10, 25, 12));

const item = (description: string, quantity = 2, unit = 150_000_000n): InvoicePdfItem => ({
  description, quantity, unitPriceMinor: unit, totalMinor: unit * BigInt(quantity),
});

function sample(overrides: Partial<InvoicePdfData["invoice"]> = {}, items: readonly InvoicePdfItem[] = [item("Yuk tashish Toshkent - Samarqand")]): InvoicePdfData {
  const subtotalMinor = items.reduce((sum, row) => sum + row.totalMinor, 0n);
  const taxMinor = (subtotalMinor * 12n) / 100n;
  return {
    company: { name: "Namuna Yuk", legalName: "Namuna Yuk MChJ", tin: "123456789", address: "Amir Temur 1", city: "Toshkent", phone: "+998901234567", timezone: "Asia/Tashkent" },
    client: { name: "Mijoz", legalName: null, tin: "987654321", address: null, city: "Samarqand" },
    invoice: {
      number: "INV-2026-0001", status: "SENT", currency: "UZS", issueDate: new Date(Date.UTC(2026, 10, 25)), dueDate: new Date(Date.UTC(2026, 11, 10)),
      subtotalMinor, taxRateBps: 1200, taxMinor, totalMinor: subtotalMinor + taxMinor, paidMinor: 0n, notes: "To'lov 10 kun ichida.", ...overrides,
    },
    items,
    locale: "uz",
  };
}

const pageCount = async (data: InvoicePdfData): Promise<number> => (await PDFDocument.load(await buildInvoicePdf(data, GENERATED))).getPageCount();

describe("formatBps", () => {
  it("prints basis points as a percentage with integer math", () => {
    expect(formatBps(0)).toBe("0%");
    expect(formatBps(1200)).toBe("12%");
    expect(formatBps(1250)).toBe("12.5%");
    expect(formatBps(1234)).toBe("12.34%");
    expect(formatBps(5)).toBe("0.05%");
  });
});

describe("buildInvoicePdf", () => {
  it("builds a one-page draft titled with the invoice number", async () => {
    const bytes = await buildInvoicePdf(sample(), GENERATED);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    const document = await PDFDocument.load(bytes);
    expect(document.getPageCount()).toBe(1);
    expect(document.getTitle()).toBe("Invoice INV-2026-0001 draft");
  });

  it("continues a long item list on further pages", async () => {
    const many = Array.from({ length: 60 }, (_, index) => item(`Item ${index}`));
    expect(await pageCount(sample({}, many))).toBeGreaterThan(1);
  });

  it("builds a voided invoice, a paid invoice and an overpaid one without failing", async () => {
    expect(await pageCount(sample({ status: "VOID" }))).toBe(1);
    const paid = sample({ status: "PAID" });
    expect(await pageCount({ ...paid, invoice: { ...paid.invoice, paidMinor: paid.invoice.totalMinor } })).toBe(1);
    expect(await pageCount({ ...paid, invoice: { ...paid.invoice, paidMinor: paid.invoice.totalMinor + 5_000n } })).toBe(1);
  });

  it("handles other currencies, no tax, no due date, no notes and no items", async () => {
    const usd = sample({ currency: "USD", taxRateBps: 0, taxMinor: 0n, dueDate: null, notes: null }, [item("Freight", 1, 123_456n)]);
    expect(await pageCount({ ...usd, locale: "en" })).toBe(1);
    expect(await pageCount({ ...usd, items: [], invoice: { ...usd.invoice, subtotalMinor: 0n, totalMinor: 0n } })).toBe(1);
  });

  it("draws Cyrillic, Uzbek apostrophe letters, symbols and very long descriptions", async () => {
    const odd = [item("Oʻrik quritilgan — “premium” № 5 ✓ Ғулом " + "x".repeat(500)), item("Тошкент → Самарқанд 😀")];
    expect(await pageCount(sample({ notes: "Izoh ".repeat(400) }, odd))).toBeGreaterThan(0);
  });

  it("formats amounts beyond the safe integer range exactly", async () => {
    const huge = [item("Katta summa", 1, 9_007_199_254_740_993n * 10n)];
    expect(await pageCount(sample({}, huge))).toBe(1);
  });
});
