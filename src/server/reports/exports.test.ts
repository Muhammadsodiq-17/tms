import ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { reportMessages } from "@/lib/i18n/report-messages";
import { loadDashboard } from "./dashboard";
import { buildMonthlyWorkbook, moneyCell, safeText } from "./export-excel";
import { buildMonthlyPdf, pdfSafe } from "./export-pdf";
import { createReportsWorld, NOW } from "./testing";
import type { TripProfit } from "./trip-profit";

describe("Excel helpers", () => {
  it("writes amounts as numbers and keeps huge ones exact as text", () => {
    expect(moneyCell(12_345n, "USD")).toBe(123.45);
    expect(moneyCell(-5n, "UZS")).toBe(-0.05);
    expect(moneyCell(0n, "EUR")).toBe(0);
    expect(moneyCell(10n ** 20n, "UZS")).toBe("1,000,000,000,000,000,000.00");
    expect(moneyCell(9_007_199_254_740_993n, "UZS")).toBe("90,071,992,547,409.93");
  });

  it("defuses text that would run as a formula", () => {
    expect(safeText('=HYPERLINK("http://evil.test")')).toBe('\'=HYPERLINK("http://evil.test")');
    expect(safeText("+1")).toBe("'+1");
    expect(safeText("-1")).toBe("'-1");
    expect(safeText("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(safeText("Client One")).toBe("Client One");
  });
});

describe("monthly workbook", () => {
  it("prefixes risky client names in the trip sheet and shows converted amounts", async () => {
    const world = createReportsWorld();
    const dashboard = await loadDashboard(world.deps, { companyId: "company-a", userId: "owner-a", canFinance: true, kind: "month", anchor: null });
    const trips: TripProfit = {
      period: dashboard.period,
      viewCurrency: "UZS",
      total: 1,
      limit: 50,
      offset: 0,
      items: [
        {
          orderId: "o1",
          number: "=1+1",
          status: "IN_TRANSIT",
          clientName: '=HYPERLINK("http://evil.test")',
          plannedPickupAt: NOW,
          lines: [],
          converted: { currency: "UZS", revenueMinor: 1_200_000_000n, expensesMinor: 120_000_000n, profitMinor: 1_080_000_000n, missing: [] },
        },
      ],
    };
    const bytes = await buildMonthlyWorkbook({ dashboard, trips, m: reportMessages.en });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes.buffer as ArrayBuffer);
    const sheet = workbook.getWorksheet("Trip profit");
    expect(sheet).toBeDefined();
    const row = sheet?.getRow(2);
    expect(row?.getCell(1).value).toBe("'=1+1");
    expect(row?.getCell(2).value).toBe('\'=HYPERLINK("http://evil.test")');
    expect(row?.getCell(4).value).toBe("UZS");
    expect(row?.getCell(7).value).toBe(10_800_000);
  });

  it("builds an empty report for a company without data", async () => {
    const world = createReportsWorld();
    const dashboard = await loadDashboard(world.deps, { companyId: "company-c", userId: "owner-c", canFinance: true, kind: "month", anchor: null });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load((await buildMonthlyWorkbook({ dashboard, trips: null, m: reportMessages.uz })).buffer as ArrayBuffer);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(["Umumiy koʻrsatkichlar", "Moliya"]);
  });
});

describe("monthly PDF", () => {
  it("replaces characters the standard fonts cannot draw", () => {
    const safe = pdfSafe("Yoʻlda — Заказ ‘x’");
    expect(safe).toMatch(/^[\x20-\x7E\u00A0-\u00FF]*$/);
    expect(safe.startsWith("Yo'lda ")).toBe(true);
    expect(pdfSafe("Plain 123")).toBe("Plain 123");
  });

  it("produces a loadable document for an empty company", async () => {
    const world = createReportsWorld();
    const dashboard = await loadDashboard(world.deps, { companyId: "company-c", userId: "owner-c", canFinance: true, kind: "month", anchor: null });
    const bytes = await buildMonthlyPdf({ dashboard, m: reportMessages.en, generatedAt: NOW });
    expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe("%PDF");
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  });

  it("starts a new page when the content is long", async () => {
    const world = createReportsWorld();
    const dashboard = await loadDashboard(world.deps, { companyId: "company-a", userId: "owner-a", canFinance: true, kind: "month", anchor: null });
    const long = {
      ...dashboard,
      finance: dashboard.finance === null ? null : { ...dashboard.finance, blocks: [...dashboard.finance.blocks, ...dashboard.finance.blocks, ...dashboard.finance.blocks] },
    };
    const bytes = await buildMonthlyPdf({ dashboard: long, m: reportMessages.en, generatedAt: NOW });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(1);
  });
});