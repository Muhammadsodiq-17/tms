import ExcelJS from "exceljs";
import { CURRENCY_MINOR_DIGITS, formatMinor, type CurrencyCode } from "@/lib/money";
import type { ReportMessages } from "@/lib/i18n/report-messages";
import type { Dashboard } from "./dashboard";
import type { TripProfit } from "./trip-profit";

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const MONEY_FORMAT = "#,##0.00";

/** A number for amounts that fit a double exactly, otherwise exact text. */
export function moneyCell(minor: bigint, currency: CurrencyCode): number | string {
  const absolute = minor < 0n ? -minor : minor;
  if (absolute > MAX_SAFE) return formatMinor(minor, currency, "en", { fraction: "always" });
  return Number(minor) / 10 ** CURRENCY_MINOR_DIGITS[currency];
}

/** Stops spreadsheet programs from running a text cell as a formula. */
export function safeText(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

const sheetName = (name: string): string => name.slice(0, 31);

function moneyRow(sheet: ExcelJS.Worksheet, label: string, amount: bigint, currency: CurrencyCode): void {
  const row = sheet.addRow([label, moneyCell(amount, currency)]);
  row.getCell(2).numFmt = MONEY_FORMAT;
}

export interface MonthlyWorkbookInput {
  dashboard: Dashboard;
  trips: TripProfit | null;
  m: ReportMessages;
}

export async function buildMonthlyWorkbook(input: MonthlyWorkbookInput): Promise<Uint8Array> {
  const { dashboard, trips, m } = input;
  const workbook = new ExcelJS.Workbook();

  const summary = workbook.addWorksheet(sheetName(m["report.summary"]));
  summary.addRow([m["report.title"]]).font = { bold: true, size: 14 };
  summary.addRow([m["report.period"], dashboard.period.key]);
  summary.addRow([]);
  summary.addRow([m["kpi.activeTrips"], dashboard.kpis.activeTrips]);
  summary.addRow([m["kpi.dueToday"], dashboard.kpis.dueToday]);
  summary.addRow([m["kpi.overdue"], dashboard.kpis.overdue]);
  summary.addRow([m["kpi.vehicles"], `${dashboard.kpis.vehicles.free} / ${dashboard.kpis.vehicles.total}`]);
  summary.addRow([m["kpi.drivers"], `${dashboard.kpis.drivers.free} / ${dashboard.kpis.drivers.total}`]);
  summary.addRow([]);
  summary.addRow([m["chart.status"], m["report.count"]]).font = { bold: true };
  for (const entry of dashboard.ordersByStatus) summary.addRow([m[`status.${entry.status}`], entry.count]);
  summary.addRow([]);
  summary.addRow([m["chart.weeks"]]).font = { bold: true };
  for (const week of dashboard.tripsPerWeek) summary.addRow([week.weekStart, week.count]);
  summary.getColumn(1).width = 36;
  summary.getColumn(2).width = 18;

  const finance = dashboard.finance;
  if (finance !== null) {
    const sheet = workbook.addWorksheet(sheetName(m["finance.title"]));
    sheet.getColumn(1).width = 36;
    sheet.getColumn(2).width = 20;
    sheet.getColumn(3).width = 20;
    for (const block of finance.blocks) {
      sheet.addRow([`${m["report.currency"]}: ${block.currency}`]).font = { bold: true, size: 12 };
      moneyRow(sheet, m["finance.revenue"], block.revenueMinor, block.currency);
      moneyRow(sheet, m["finance.expenses"], block.expensesMinor, block.currency);
      moneyRow(sheet, m["finance.net"], block.netMinor, block.currency);
      const margin = sheet.addRow([m["finance.margin"], block.marginBps === null ? "-" : block.marginBps / 10_000]);
      if (block.marginBps !== null) margin.getCell(2).numFmt = "0.00%";
      moneyRow(sheet, m["payments.received"], block.receivedMinor, block.currency);
      moneyRow(sheet, m["payments.pending"], block.pendingMinor, block.currency);
      sheet.addRow([]);
      sheet.addRow([m["report.month"], m["chart.revenue"], m["chart.profit"]]).font = { bold: true };
      for (const month of block.monthly) {
        const row = sheet.addRow([month.month, moneyCell(month.revenueMinor, block.currency), moneyCell(month.profitMinor, block.currency)]);
        row.getCell(2).numFmt = MONEY_FORMAT;
        row.getCell(3).numFmt = MONEY_FORMAT;
      }
      sheet.addRow([]);
      sheet.addRow([m["chart.expenses"]]).font = { bold: true };
      for (const item of block.expenseBreakdown) moneyRow(sheet, m[`category.${item.category}`], item.amountMinor, block.currency);
      sheet.addRow([]);
    }
  }

  if (trips !== null) {
    const sheet = workbook.addWorksheet(sheetName(m["report.trips"]));
    sheet.addRow([
      m["report.order"],
      m["report.client"],
      m["report.status"],
      m["report.currency"],
      m["finance.revenue"],
      m["finance.expenses"],
      m["chart.profit"],
    ]).font = { bold: true };
    for (const trip of trips.items) {
      const head = [safeText(trip.number), safeText(trip.clientName), m[`status.${trip.status}`]];
      const lines = trip.converted === null ? trip.lines : [trip.converted];
      if (lines.length === 0) {
        sheet.addRow(head);
        continue;
      }
      for (const line of lines) {
        const row = sheet.addRow([
          ...head,
          line.currency,
          moneyCell(line.revenueMinor, line.currency),
          moneyCell(line.expensesMinor, line.currency),
          moneyCell(line.profitMinor, line.currency),
        ]);
        for (const column of [5, 6, 7]) row.getCell(column).numFmt = MONEY_FORMAT;
      }
    }
    [18, 28, 18, 10, 18, 18, 18].forEach((width, index) => {
      sheet.getColumn(index + 1).width = width;
    });
  }

  return new Uint8Array(await workbook.xlsx.writeBuffer());
}