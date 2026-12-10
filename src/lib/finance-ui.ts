import type { InvoiceStatus } from "@prisma/client";
import type { AppLocale } from "@/lib/i18n/locales";
import { applyBps, formatMinor, minorFromJson, minorToJson, tryParseMinor, type CurrencyCode } from "@/lib/money";

/** Pure helpers behind the invoice and payment screens. The server still checks every rule again. */

export type InvoiceTone = "muted" | "danger";

export const invoiceTone = (status: InvoiceStatus, overdue: boolean): InvoiceTone => (status === "VOID" || overdue ? "danger" : "muted");
export const canSendInvoice = (status: InvoiceStatus): boolean => status === "DRAFT";
export const canVoidInvoice = (status: InvoiceStatus): boolean => status === "DRAFT" || status === "SENT" || status === "PARTIAL";
export const canRecordPayment = (status: InvoiceStatus): boolean => status === "SENT" || status === "PARTIAL";

/** "1 500 000 UZS" from a decimal string of minor units; an unreadable value is shown as it came. */
export function formatAmount(minor: string, currency: CurrencyCode, locale: AppLocale): string {
  try {
    return `${formatMinor(minorFromJson(minor), currency, locale)} ${currency}`;
  } catch {
    return `${minor} ${currency}`;
  }
}

/** 1200 -> "12%", 1250 -> "12.5%", 5 -> "0.05%". */
export function formatBps(basisPoints: number): string {
  const whole = Math.trunc(basisPoints / 100);
  const rest = Math.abs(basisPoints % 100);
  if (rest === 0) return `${whole}%`;
  return `${whole}.${String(rest).padStart(2, "0").replace(/0$/, "")}%`;
}

/** "" is 0; "12" is 1200; "12,5" is 1250; more than two decimals or above 100 is null. */
export function parseTaxPercent(text: string): number | null {
  const clean = text.trim().replace(",", ".");
  if (clean === "") return 0;
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(clean);
  if (match === null) return null;
  const basisPoints = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return basisPoints <= 10_000 ? basisPoints : null;
}

const QUANTITY = /^[1-9][0-9]{0,5}$/;
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export const isDay = (value: string): boolean => {
  if (!DAY.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

export interface LineDraft {
  description: string;
  quantity: string;
  unitPrice: string;
}

export const emptyLine = (): LineDraft => ({ description: "", quantity: "1", unitPrice: "" });
const isBlank = (line: LineDraft): boolean => line.description.trim() === "" && line.unitPrice.trim() === "";

interface ParsedLine {
  description: string;
  quantity: number;
  unitPriceMinor: bigint;
}

function parseLine(line: LineDraft, currency: CurrencyCode): ParsedLine | null {
  const description = line.description.trim();
  const quantityText = line.quantity.trim();
  const unitPriceMinor = tryParseMinor(line.unitPrice, currency);
  if (description === "" || description.length > 200 || !QUANTITY.test(quantityText) || unitPriceMinor === null || unitPriceMinor < 1n) return null;
  return { description, quantity: Number(quantityText), unitPriceMinor };
}

export interface OrderChoice {
  id: string;
  number: string;
  /** Decimal string of minor units, in the order's currency. */
  priceMinor: string;
}

export interface Preview {
  subtotalMinor: bigint;
  taxMinor: bigint;
  totalMinor: bigint;
  /** Lines that are filled in but cannot be priced yet; blank lines are ignored. */
  invalidLines: number;
}

/** What the server will compute: order prices plus lines, then tax with applyBps. Shown before saving. */
export function previewTotals(input: {
  orders: readonly OrderChoice[];
  lines: readonly LineDraft[];
  taxRateBps: number;
  currency: CurrencyCode;
}): Preview {
  let subtotalMinor = 0n;
  let invalidLines = 0;
  for (const order of input.orders) subtotalMinor += minorFromJson(order.priceMinor);
  for (const line of input.lines) {
    if (isBlank(line)) continue;
    const parsed = parseLine(line, input.currency);
    if (parsed === null) invalidLines += 1;
    else subtotalMinor += parsed.unitPriceMinor * BigInt(parsed.quantity);
  }
  const taxMinor = applyBps(subtotalMinor, input.taxRateBps);
  return { subtotalMinor, taxMinor, totalMinor: subtotalMinor + taxMinor, invalidLines };
}

export type InvoiceFormError = "CLIENT_REQUIRED" | "ISSUE_DATE_REQUIRED" | "DATE_INVALID" | "DUE_BEFORE_ISSUE" | "TAX_INVALID" | "LINE_INVALID" | "NO_ITEMS";

export interface InvoiceFormInput {
  clientId: string;
  currency: CurrencyCode;
  issueDate: string;
  dueDate: string;
  taxPercent: string;
  notes: string;
  orderIds: readonly string[];
  lines: readonly LineDraft[];
}

export type InvoiceFormResult = { ok: true; body: Record<string, unknown> } | { ok: false; error: InvoiceFormError };

/** The JSON for POST /api/invoices. Amounts go as decimal strings of minor units, never as numbers. */
export function buildInvoiceBody(form: InvoiceFormInput): InvoiceFormResult {
  if (form.clientId === "") return { ok: false, error: "CLIENT_REQUIRED" };
  if (form.issueDate.trim() === "") return { ok: false, error: "ISSUE_DATE_REQUIRED" };
  if (!isDay(form.issueDate) || (form.dueDate !== "" && !isDay(form.dueDate))) return { ok: false, error: "DATE_INVALID" };
  if (form.dueDate !== "" && form.dueDate < form.issueDate) return { ok: false, error: "DUE_BEFORE_ISSUE" };
  const taxRateBps = parseTaxPercent(form.taxPercent);
  if (taxRateBps === null) return { ok: false, error: "TAX_INVALID" };

  const items: Array<Record<string, unknown>> = form.orderIds.map((orderId) => ({ kind: "order", orderId }));
  for (const line of form.lines) {
    if (isBlank(line)) continue;
    const parsed = parseLine(line, form.currency);
    if (parsed === null) return { ok: false, error: "LINE_INVALID" };
    items.push({ kind: "line", description: parsed.description, quantity: parsed.quantity, unitPriceMinor: minorToJson(parsed.unitPriceMinor) });
  }
  if (items.length === 0) return { ok: false, error: "NO_ITEMS" };

  const notes = form.notes.trim();
  return {
    ok: true,
    body: {
      clientId: form.clientId,
      currency: form.currency,
      issueDate: form.issueDate,
      ...(form.dueDate === "" ? {} : { dueDate: form.dueDate }),
      taxRateBps,
      ...(notes === "" ? {} : { notes }),
      items,
    },
  };
}

export type PaymentFormError = "AMOUNT_INVALID" | "DATE_INVALID";

export interface PaymentFormInput {
  amount: string;
  currency: CurrencyCode;
  method: "CASH" | "TRANSFER" | "CARD" | "OTHER";
  paidAt: string;
  reference: string;
  notes: string;
}

export type PaymentFormResult = { ok: true; body: Record<string, unknown> } | { ok: false; error: PaymentFormError };

/** The JSON for POST /api/invoices/:id/payments. The applied amount and the rate are decided by the server. */
export function buildPaymentBody(form: PaymentFormInput): PaymentFormResult {
  const amountMinor = tryParseMinor(form.amount, form.currency);
  if (amountMinor === null || amountMinor < 1n) return { ok: false, error: "AMOUNT_INVALID" };
  if (form.paidAt !== "" && !isDay(form.paidAt)) return { ok: false, error: "DATE_INVALID" };
  const reference = form.reference.trim();
  const notes = form.notes.trim();
  return {
    ok: true,
    body: {
      amountMinor: minorToJson(amountMinor),
      currency: form.currency,
      method: form.method,
      ...(form.paidAt === "" ? {} : { paidAt: form.paidAt }),
      ...(reference === "" ? {} : { reference }),
      ...(notes === "" ? {} : { notes }),
    },
  };
}