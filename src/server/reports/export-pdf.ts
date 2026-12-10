import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { formatMinor, type CurrencyCode } from "@/lib/money";
import type { ReportMessages } from "@/lib/i18n/report-messages";
import type { Dashboard } from "./dashboard";

/**
 * The standard PDF fonts only cover Latin-1. Apostrophe-like letters become "'" and every other
 * character outside Latin-1 becomes "?". Callers pass Latin-script messages (Uzbek or English).
 */
export function pdfSafe(text: string): string {
  return text.replace(/[\u02BB\u02BC\u2018\u2019]/g, "'").replace(/[^\x20-\x7E\u00A0-\u00FF]/g, "?");
}

const amount = (minor: bigint, currency: CurrencyCode): string =>
  `${formatMinor(minor, currency, "en", { fraction: "always" })} ${currency}`;

export interface MonthlyPdfInput {
  dashboard: Dashboard;
  m: ReportMessages;
  generatedAt: Date;
}

export async function buildMonthlyPdf(input: MonthlyPdfInput): Promise<Uint8Array> {
  const { dashboard, m } = input;
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const width = 595.28;
  const height = 841.89;
  const margin = 50;
  let page = doc.addPage([width, height]);
  let y = height - margin;

  const line = (text: string, options: { size?: number; bold?: boolean; indent?: number } = {}): void => {
    const size = options.size ?? 10;
    if (y < margin + size) {
      page = doc.addPage([width, height]);
      y = height - margin;
    }
    page.drawText(pdfSafe(text), {
      x: margin + (options.indent ?? 0),
      y,
      size,
      font: options.bold === true ? bold : font,
      color: rgb(0.1, 0.1, 0.1),
    });
    y -= size + 6;
  };
  const gap = (): void => {
    y -= 8;
  };

  line(m["report.title"], { size: 18, bold: true });
  line(`${m["report.period"]}: ${dashboard.period.key} (${dashboard.period.timezone})`);
  line(`${m["report.generated"]}: ${input.generatedAt.toISOString().slice(0, 10)}`);
  gap();

  line(m["report.summary"], { size: 13, bold: true });
  line(`${m["kpi.activeTrips"]}: ${dashboard.kpis.activeTrips}`, { indent: 10 });
  line(`${m["kpi.dueToday"]}: ${dashboard.kpis.dueToday}`, { indent: 10 });
  line(`${m["kpi.overdue"]}: ${dashboard.kpis.overdue}`, { indent: 10 });
  line(`${m["kpi.vehicles"]}: ${dashboard.kpis.vehicles.free} / ${dashboard.kpis.vehicles.total}`, { indent: 10 });
  line(`${m["kpi.drivers"]}: ${dashboard.kpis.drivers.free} / ${dashboard.kpis.drivers.total}`, { indent: 10 });
  gap();

  line(m["chart.status"], { size: 13, bold: true });
  for (const entry of dashboard.ordersByStatus) line(`${m[`status.${entry.status}`]}: ${entry.count}`, { indent: 10 });
  gap();

  const finance = dashboard.finance;
  if (finance !== null) {
    line(m["finance.title"], { size: 13, bold: true });
    if (!finance.hasData) line(m["finance.empty"], { indent: 10 });
    for (const block of finance.blocks) {
      line(`${m["report.currency"]}: ${block.currency}`, { bold: true, indent: 10 });
      line(`${m["finance.revenue"]}: ${amount(block.revenueMinor, block.currency)}`, { indent: 20 });
      line(`${m["finance.expenses"]}: ${amount(block.expensesMinor, block.currency)}`, { indent: 20 });
      line(`${m["finance.net"]}: ${amount(block.netMinor, block.currency)}`, { indent: 20 });
      line(`${m["finance.margin"]}: ${block.marginBps === null ? "-" : `${(block.marginBps / 100).toFixed(2)}%`}`, { indent: 20 });
      line(`${m["payments.received"]}: ${amount(block.receivedMinor, block.currency)}`, { indent: 20 });
      line(`${m["payments.pending"]}: ${amount(block.pendingMinor, block.currency)}`, { indent: 20 });
      for (const item of block.expenseBreakdown) {
        line(`${m[`category.${item.category}`]}: ${amount(item.amountMinor, block.currency)}`, { indent: 30 });
      }
      for (const month of block.monthly) {
        line(`${month.month}: ${amount(month.revenueMinor, block.currency)} / ${amount(month.profitMinor, block.currency)}`, { indent: 30 });
      }
      gap();
    }
  }

  return doc.save();
}