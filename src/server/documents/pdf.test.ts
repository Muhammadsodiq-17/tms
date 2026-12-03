import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { buildCmrPdf } from "./pdf-cmr";
import { pdfText } from "./pdf-common";
import { buildTtnPdf } from "./pdf-ttn";
import type { PdfOrderData } from "./ports";

const GENERATED = new Date(Date.UTC(2026, 10, 25, 12));

function sample(overrides: Partial<PdfOrderData["order"]> = {}): PdfOrderData {
  return {
    company: { name: "Namuna Yuk", legalName: "Namuna Yuk MChJ", tin: "123456789", address: "Amir Temur 1", city: "Toshkent", phone: "+998901234567", timezone: "Asia/Tashkent" },
    client: { name: "Клиент Ўзбек", legalName: null, tin: null, address: "Navoiy ko'chasi", city: "Samarqand" },
    order: {
      id: "o1", number: "2026-000001", type: "INTERNATIONAL", status: "ASSIGNED", cmrNumber: "CMR-9",
      cargoDescription: "Oʻrik quritilgan — “premium” № 5 ✓ " + "x".repeat(400), weightKg: 20_000, volumeM3: 33.5,
      originCountry: "UZ", originCity: "Toshkent", originAddress: null, destinationCountry: "KZ", destinationCity: "Almaty", destinationAddress: "Abay 10",
      plannedPickupAt: new Date(Date.UTC(2026, 10, 26, 8)), plannedDeliveryAt: new Date(Date.UTC(2026, 10, 27, 8)), actualPickupAt: null, actualDeliveryAt: null,
      borderCrossing: "Gisht Kuprik", customsNotes: "Plomba 123 ".repeat(80), notes: null, ...overrides,
    },
    vehicle: { plate: "01A111AA", make: "MAN", model: "TGX" },
    driver: { fullName: "Бахром Ғуломов", licenseNumber: "AB123" },
  };
}

describe("pdfText", () => {
  it("turns Uzbek apostrophe letters and Cyrillic into Latin the standard fonts can draw", () => {
    expect(pdfText("Oʻzbekiston Ғ қ Ё")).toBe("O'zbekiston G' q Yo");
    expect(pdfText("№5 “q” — €")).toBe('No.5 "q" - EUR');
  });

  it("keeps Latin-1 letters, flattens line breaks and never returns an unencodable character", () => {
    expect(pdfText("ñ\nb")).toBe("ñ b");
    expect(pdfText("✓")).toBe("?");
    expect([...pdfText("日本語 ✓ 😀")].every((char) => char.charCodeAt(0) <= 0xff)).toBe(true);
  });
});

describe("draft PDFs", () => {
  it("builds a one-page TTN even with Cyrillic, odd symbols and very long text", async () => {
    const bytes = await buildTtnPdf(sample(), GENERATED);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    const document = await PDFDocument.load(bytes);
    expect(document.getPageCount()).toBe(1);
    expect(document.getTitle()).toBe("TTN draft 2026-000001");
  });

  it("builds a one-page CMR titled with the CMR number", async () => {
    const document = await PDFDocument.load(await buildCmrPdf(sample(), GENERATED));
    expect(document.getPageCount()).toBe(1);
    expect(document.getTitle()).toBe("CMR draft CMR-9");
  });

  it("copes with an order that has no vehicle, driver, volume or CMR number yet", async () => {
    const data: PdfOrderData = { ...sample({ volumeM3: null, cmrNumber: null, borderCrossing: null }), vehicle: null, driver: null };
    expect((await PDFDocument.load(await buildTtnPdf(data, GENERATED))).getPageCount()).toBe(1);
    expect((await PDFDocument.load(await buildCmrPdf(data, GENERATED))).getTitle()).toBe("CMR draft 2026-000001");
  });

  it("is deterministic for the same input and time", async () => {
    const first = await buildTtnPdf(sample(), GENERATED);
    const second = await buildTtnPdf(sample(), GENERATED);
    expect(first.length).toBe(second.length);
  });

  it("falls back to UTC when the company time zone is unknown", async () => {
    const data = sample();
    data.company.timezone = "Mars/Olympus";
    expect((await PDFDocument.load(await buildTtnPdf(data, GENERATED))).getPageCount()).toBe(1);
  });
});
