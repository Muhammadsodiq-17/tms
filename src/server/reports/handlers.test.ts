import ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { handleAnalytics, handleDashboard, handleExport, handleTripProfit } from "./handlers";
import { createReportsWorld, sessionRequest, setUsdRate, setViewCurrency, type ReportsWorld } from "./testing";

const call = (
  handler: (request: Request, deps: ReportsWorld["deps"]) => Promise<Response>,
  world: ReportsWorld,
  userId: string,
  path: string,
) => handler(sessionRequest(userId, path), world.deps);

async function workbookOf(response: Response): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await response.arrayBuffer());
  return workbook;
}

function cellValues(workbook: ExcelJS.Workbook): unknown[] {
  const values: unknown[] = [];
  workbook.eachSheet((sheet) => sheet.eachRow((row) => row.eachCell((cell) => values.push(cell.value))));
  return values;
}

describe("permissions", () => {
  it("dashboard: REPORTS view is needed, FINANCE view widens the answer", async () => {
    const world = createReportsWorld();
    const finance = async (userId: string) =>
      ((await (await call(handleDashboard, world, userId, "/api/reports/dashboard")).json()) as { finance: unknown }).finance;

    expect(await finance("owner-a")).not.toBeNull();
    expect(await finance("manager-a")).not.toBeNull();
    expect(await finance("dispatcher-a")).toBeNull();
    expect((await call(handleDashboard, world, "accountant-a", "/api/reports/dashboard")).status).toBe(403);
    expect((await call(handleDashboard, world, "driver-a", "/api/reports/dashboard")).status).toBe(403);
    expect((await call(handleDashboard, world, "nobody", "/api/reports/dashboard")).status).toBe(401);
  });

  it("trip profit needs both REPORTS and FINANCE view", async () => {
    const world = createReportsWorld();
    const status = async (userId: string) => (await call(handleTripProfit, world, userId, "/api/reports/trip-profit")).status;
    expect(await status("owner-a")).toBe(200);
    expect(await status("manager-a")).toBe(200);
    expect(await status("dispatcher-a")).toBe(403);
    expect(await status("accountant-a")).toBe(403);
    expect(await status("driver-a")).toBe(403);
    expect(await status("nobody")).toBe(401);
  });

  it("export is allowed with REPORTS view and drops finance without FINANCE view", async () => {
    const world = createReportsWorld();
    const full = await workbookOf(await call(handleExport, world, "owner-a", "/api/reports/export?format=xlsx"));
    expect(full.worksheets.map((sheet) => sheet.name)).toEqual(["Umumiy koʻrsatkichlar", "Moliya", "Reyslar foydasi"]);
    const limited = await workbookOf(await call(handleExport, world, "dispatcher-a", "/api/reports/export?format=xlsx"));
    expect(limited.worksheets.map((sheet) => sheet.name)).toEqual(["Umumiy koʻrsatkichlar"]);
    expect((await call(handleExport, world, "accountant-a", "/api/reports/export")).status).toBe(403);
    expect((await call(handleExport, world, "nobody", "/api/reports/export")).status).toBe(401);
  });
});

describe("add-on gate for analytics", () => {
  it("answers 403 ADDON_REQUIRED without the ANALYTICS add-on and 200 with it", async () => {
    const world = createReportsWorld();
    const ok = await call(handleAnalytics, world, "owner-a", "/api/reports/analytics");
    expect(ok.status).toBe(200);
    world.analytics.delete("company-a");
    const blocked = await call(handleAnalytics, world, "owner-a", "/api/reports/analytics");
    expect(blocked.status).toBe(403);
    expect(await blocked.text()).toContain("ADDON_REQUIRED");
  });

  it("still needs the permission, and hides the client revenue without FINANCE view", async () => {
    const world = createReportsWorld();
    expect((await call(handleAnalytics, world, "accountant-a", "/api/reports/analytics")).status).toBe(403);
    expect((await call(handleAnalytics, world, "nobody", "/api/reports/analytics")).status).toBe(401);
    const body = (await (await call(handleAnalytics, world, "dispatcher-a", "/api/reports/analytics")).json()) as { topClients: unknown };
    expect(body.topClients).toBeNull();
  });
});

describe("query validation", () => {
  it.each([
    ["/api/reports/dashboard?period=week"],
    ["/api/reports/dashboard?month=2026-13"],
    ["/api/reports/trip-profit?limit=0"],
    ["/api/reports/trip-profit?limit=201"],
    ["/api/reports/trip-profit?offset=-1"],
    ["/api/reports/analytics?month=nonsense"],
    ["/api/reports/export?format=csv"],
    ["/api/reports/export?month=2026-00"],
  ])("rejects %s", async (path) => {
    const handler = path.includes("trip-profit")
      ? handleTripProfit
      : path.includes("analytics")
        ? handleAnalytics
        : path.includes("export")
          ? handleExport
          : handleDashboard;
    expect((await call(handler, createReportsWorld(), "owner-a", path)).status).toBe(400);
  });
});

describe("JSON shape", () => {
  it("sends money as decimal strings and dates as ISO strings", async () => {
    const world = createReportsWorld();
    const body = (await (await call(handleDashboard, world, "owner-a", "/api/reports/dashboard")).json()) as {
      period: { key: string; from: string; to: string; timezone: string };
      finance: { blocks: Array<{ currency: string; revenueMinor: string; marginBps: number | null }> };
    };
    expect(body.period).toEqual({
      kind: "month",
      key: "2026-12",
      from: "2026-11-30T19:00:00.000Z",
      to: "2026-12-31T19:00:00.000Z",
      timezone: "Asia/Tashkent",
    });
    expect(body.finance.blocks[0]).toMatchObject({ currency: "UZS", revenueMinor: "201000000", marginBps: 7512 });
  });

  it("converts for the view currency without touching stored data", async () => {
    const world = createReportsWorld();
    setUsdRate(world, "company-a", 12_000_000_000n);
    setViewCurrency(world, "owner-a", "UZS");
    const before = world.snapshot();
    const body = (await (await call(handleDashboard, world, "owner-a", "/api/reports/dashboard")).json()) as {
      finance: { mode: string; blocks: Array<{ revenueMinor: string }> };
    };
    expect(body.finance).toMatchObject({ mode: "converted", blocks: [{ revenueMinor: "1401000000" }] });
    expect(world.snapshot()).toBe(before);
  });
});

describe("tenant isolation", () => {
  it("dashboard: company A never sees company B's numbers, whatever the query says", async () => {
    const world = createReportsWorld();
    const a = await (await call(handleDashboard, world, "owner-a", "/api/reports/dashboard?companyId=company-b")).text();
    expect(a).toContain("201000000");
    expect(a).not.toContain("777777");
    expect(a).not.toContain("666666");
    const b = await (await call(handleDashboard, world, "owner-b", "/api/reports/dashboard?companyId=company-a")).text();
    expect(b).toContain("777777");
    expect(b).not.toContain("201000000");
  });

  it("trip profit, analytics and export are scoped to the session company too", async () => {
    const world = createReportsWorld();
    const trips = await (await call(handleTripProfit, world, "owner-b", "/api/reports/trip-profit?companyId=company-a")).text();
    expect(trips).toContain("TMS-B1");
    expect(trips).not.toContain("TMS-o1");

    const analytics = await (await call(handleAnalytics, world, "owner-a", "/api/reports/analytics?companyId=company-b")).text();
    expect(analytics).toContain("Client One");
    expect(analytics).not.toContain("Client B");

    const workbook = await workbookOf(await call(handleExport, world, "owner-a", "/api/reports/export?companyId=company-b"));
    const values = cellValues(workbook);
    expect(values).toContain(2_010_000);
    expect(values).not.toContain(7_777.77);
    expect(JSON.stringify(values)).not.toContain("TMS-B1");
  });
});

describe("export files", () => {
  it("returns an Excel file with the right headers and numbers", async () => {
    const world = createReportsWorld();
    const response = await call(handleExport, world, "owner-a", "/api/reports/export?format=xlsx&month=2026-12");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="report-2026-12.xlsx"');
    const values = cellValues(await workbookOf(response));
    expect(values).toContain(2_010_000); // 201,000,000 tiyin of UZS revenue
    expect(values).toContain(1000); // 100,000 cents of USD revenue
    expect(values).toContain(0.7512); // margin as a fraction
  });

  it("returns a PDF in Latin script for Uzbek and Russian users alike", async () => {
    const world = createReportsWorld();
    for (const userId of ["owner-a", "manager-a"]) {
      const response = await call(handleExport, world, userId, "/api/reports/export?format=pdf");
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/pdf");
      expect(response.headers.get("content-disposition")).toBe('attachment; filename="report-2026-12.pdf"');
      const bytes = new Uint8Array(await response.arrayBuffer());
      expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe("%PDF");
      expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThanOrEqual(1);
    }
  });
});