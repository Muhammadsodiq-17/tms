import type { InvoiceStatus } from "@prisma/client";
import { degrees, rgb } from "pdf-lib";
import {
  CONTENT_WIDTH, PAGE, drawBox, drawDraftMarks, drawTitle, finishPdf, formatDay, formatInstant, partyLines, pdfText,
  startPdf, wrapLines, type PdfKit,
} from "@/server/documents/pdf-common";
import type { PdfCompany } from "@/server/documents/ports";
import type { AppLocale } from "@/lib/i18n/locales";
import { formatMinor, type CurrencyCode } from "@/lib/money";

export interface InvoicePdfItem {
  description: string;
  quantity: number;
  unitPriceMinor: bigint;
  totalMinor: bigint;
}

export interface InvoicePdfData {
  company: PdfCompany;
  client: { name: string; legalName: string | null; tin: string | null; address: string | null; city: string | null };
  invoice: {
    number: string;
    status: InvoiceStatus;
    currency: CurrencyCode;
    issueDate: Date;
    dueDate: Date | null;
    subtotalMinor: bigint;
    taxRateBps: number;
    taxMinor: bigint;
    totalMinor: bigint;
    /** Sum of the payments that are not voided, in the invoice currency. */
    paidMinor: bigint;
    notes: string | null;
  };
  items: readonly InvoicePdfItem[];
  /** Only decides the digit grouping of amounts; all labels are English (standard PDF fonts). */
  locale: AppLocale;
}

const STATUS_LABEL: Readonly<Record<InvoiceStatus, string>> = {
  DRAFT: "Draft",
  SENT: "Sent",
  PARTIAL: "Partially paid",
  PAID: "Paid",
  VOID: "Void",
};

const COLUMNS = { no: 28, description: 235, quantity: 40, unit: 105, total: CONTENT_WIDTH - 28 - 235 - 40 - 105 } as const;
const HEADER_HEIGHT = 20;
const ROW_HEIGHT = 28;
const ROW_SIZE = 9;
const TOTALS_HEIGHT = 112;
const BOTTOM = 48;
const INK = rgb(0.1, 0.1, 0.12);
const MUTED = rgb(0.4, 0.42, 0.46);
const LINE = rgb(0.55, 0.57, 0.62);

/** 1200 -> "12%", 1250 -> "12.5%", 5 -> "0.05%". Integer math only. */
export function formatBps(basisPoints: number): string {
  const whole = Math.trunc(basisPoints / 100);
  const rest = Math.abs(basisPoints % 100);
  if (rest === 0) return `${whole}%`;
  const fraction = String(rest).padStart(2, "0").replace(/0$/, "");
  return `${whole}.${fraction}%`;
}

function drawRightAligned(kit: PdfKit, text: string, rightX: number, y: number, size: number, bold = false): void {
  const font = bold ? kit.bold : kit.font;
  const clean = pdfText(text);
  kit.page.drawText(clean, { x: rightX - font.widthOfTextAtSize(clean, size), y, size, font, color: INK });
}

function nextPage(kit: PdfKit, generatedLabel: string): number {
  kit.page = kit.doc.addPage([PAGE.width, PAGE.height]);
  drawDraftMarks(kit, generatedLabel);
  return PAGE.height - 44;
}

function drawTableHeader(kit: PdfKit, top: number): number {
  const left = PAGE.margin;
  kit.page.drawRectangle({ x: left, y: top - HEADER_HEIGHT, width: CONTENT_WIDTH, height: HEADER_HEIGHT, borderColor: LINE, borderWidth: 0.8, color: rgb(0.94, 0.95, 0.96) });
  const baseline = top - 14;
  const bold = kit.bold;
  kit.page.drawText("NO.", { x: left + 5, y: baseline, size: 7.5, font: bold, color: MUTED });
  kit.page.drawText("DESCRIPTION", { x: left + COLUMNS.no + 5, y: baseline, size: 7.5, font: bold, color: MUTED });
  const quantityRight = left + COLUMNS.no + COLUMNS.description + COLUMNS.quantity - 5;
  const unitRight = quantityRight + 5 + COLUMNS.unit - 5;
  const totalRight = left + CONTENT_WIDTH - 5;
  for (const [label, right] of [["QTY", quantityRight], ["UNIT PRICE", unitRight], ["TOTAL", totalRight]] as const) {
    kit.page.drawText(label, { x: right - bold.widthOfTextAtSize(label, 7.5), y: baseline, size: 7.5, font: bold, color: MUTED });
  }
  return top - HEADER_HEIGHT;
}

function drawRow(kit: PdfKit, top: number, index: number, item: InvoicePdfItem, data: InvoicePdfData): number {
  const left = PAGE.margin;
  const { currency } = data.invoice;
  kit.page.drawRectangle({ x: left, y: top - ROW_HEIGHT, width: CONTENT_WIDTH, height: ROW_HEIGHT, borderColor: LINE, borderWidth: 0.5 });
  kit.page.drawText(String(index + 1), { x: left + 5, y: top - 17, size: ROW_SIZE, font: kit.font, color: INK });
  const lines = wrapLines(kit.font, pdfText(item.description), ROW_SIZE, COLUMNS.description - 10, 2);
  const firstLineY = lines.length === 1 ? top - 17 : top - 12;
  lines.forEach((line, lineIndex) => {
    kit.page.drawText(line, { x: left + COLUMNS.no + 5, y: firstLineY - lineIndex * 11, size: ROW_SIZE, font: kit.font, color: INK });
  });
  const quantityRight = left + COLUMNS.no + COLUMNS.description + COLUMNS.quantity - 5;
  const unitRight = quantityRight + 5 + COLUMNS.unit - 5;
  const totalRight = left + CONTENT_WIDTH - 5;
  drawRightAligned(kit, String(item.quantity), quantityRight, top - 17, ROW_SIZE);
  drawRightAligned(kit, formatMinor(item.unitPriceMinor, currency, data.locale), unitRight, top - 17, ROW_SIZE);
  drawRightAligned(kit, formatMinor(item.totalMinor, currency, data.locale), totalRight, top - 17, ROW_SIZE);
  return top - ROW_HEIGHT;
}

function drawTotals(kit: PdfKit, top: number, data: InvoicePdfData): void {
  const { invoice } = data;
  const money = (amount: bigint): string => `${formatMinor(amount, invoice.currency, data.locale)} ${invoice.currency}`;
  const balance = invoice.totalMinor - invoice.paidMinor;
  const rows: Array<[string, string, boolean]> = [
    ["Subtotal", money(invoice.subtotalMinor), false],
    [`Tax (${formatBps(invoice.taxRateBps)})`, money(invoice.taxMinor), false],
    ["Total", money(invoice.totalMinor), true],
    ["Paid", money(invoice.paidMinor), false],
    ["Balance due", money(balance > 0n ? balance : 0n), true],
  ];
  const labelX = PAGE.margin + CONTENT_WIDTH - 250;
  rows.forEach(([label, value, strong], index) => {
    const y = top - 14 - index * 17;
    kit.page.drawText(pdfText(label), { x: labelX, y, size: 9.5, font: strong ? kit.bold : kit.font, color: strong ? INK : MUTED });
    drawRightAligned(kit, value, PAGE.margin + CONTENT_WIDTH - 5, y, 9.5, strong);
  });
  kit.page.drawLine({ start: { x: labelX, y: top - 2 }, end: { x: PAGE.margin + CONTENT_WIDTH, y: top - 2 }, thickness: 0.8, color: LINE });
}

/**
 * Original DRAFT layout of an invoice. It is not a copy of any official form and must be checked
 * against the current legal requirements before it is used. Every amount is in the invoice
 * currency; nothing is converted. Long item lists continue on further pages.
 */
export async function buildInvoicePdf(data: InvoicePdfData, generatedAt: Date): Promise<Uint8Array> {
  const zone = data.company.timezone;
  const label = formatInstant(generatedAt, zone);
  const { invoice } = data;
  const kit = await startPdf(`Invoice ${invoice.number} draft`, "Invoice draft", generatedAt);
  const left = PAGE.margin;
  const half = CONTENT_WIDTH / 2;
  let top = PAGE.height - 40;

  drawDraftMarks(kit, label);
  drawTitle(kit, "Invoice", top);
  top -= 34;

  drawBox(kit, { x: left, top, width: half, height: 44, label: "INVOICE NO.", lines: [invoice.number], size: 12 });
  drawBox(kit, { x: left + half, top, width: half, height: 44, label: "STATUS", lines: [STATUS_LABEL[invoice.status]], size: 12 });
  top -= 44;
  drawBox(kit, { x: left, top, width: half, height: 44, label: "ISSUE DATE", lines: [formatDay(invoice.issueDate, zone)], size: 11 });
  drawBox(kit, { x: left + half, top, width: half, height: 44, label: "DUE DATE", lines: [invoice.dueDate === null ? "" : formatDay(invoice.dueDate, zone)], size: 11 });
  top -= 44;
  drawBox(kit, { x: left, top, width: half, height: 92, label: "SELLER", lines: [...partyLines(data.company), data.company.phone === null ? "" : `Tel: ${data.company.phone}`] });
  drawBox(kit, { x: left + half, top, width: half, height: 92, label: "BUYER", lines: partyLines(data.client) });
  top -= 92 + 12;

  top = drawTableHeader(kit, top);
  data.items.forEach((item, index) => {
    if (top - ROW_HEIGHT < BOTTOM) top = drawTableHeader(kit, nextPage(kit, label));
    top = drawRow(kit, top, index, item, data);
  });

  if (top - TOTALS_HEIGHT < BOTTOM) top = nextPage(kit, label);
  top -= 8;
  drawTotals(kit, top, data);
  top -= TOTALS_HEIGHT - 8;

  if (invoice.notes !== null && invoice.notes !== "") {
    const height = 70;
    if (top - height < BOTTOM) top = nextPage(kit, label);
    drawBox(kit, { x: left, top, width: CONTENT_WIDTH, height, label: "NOTES", lines: [invoice.notes] });
  }

  if (invoice.status === "VOID") {
    for (const page of kit.doc.getPages()) {
      page.drawText("VOID", { x: 150, y: 330, size: 140, font: kit.bold, color: rgb(0.75, 0.12, 0.1), opacity: 0.22, rotate: degrees(35) });
    }
  }
  return finishPdf(kit);
}
