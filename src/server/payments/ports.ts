import type { Currency, InvoiceStatus, PaymentMethod } from "@prisma/client";
import type { Page } from "@/server/domain/ports";
import type { InvoiceRecord, InvoicesDeps } from "@/server/invoices/ports";
import type { AuditEntry } from "@/server/ports";

export interface PaymentRecord {
  id: string;
  companyId: string;
  invoiceId: string;
  invoiceNumber: string;
  clientId: string;
  clientName: string;
  amountMinor: bigint;
  currency: Currency;
  /** Paid currency -> invoice currency, scale 1_000_000. Always 1_000_000 in 7b (same currency only). */
  exchangeRateScaled: bigint;
  /** In the invoice currency. Equals amountMinor in 7b. */
  appliedMinor: bigint;
  method: PaymentMethod;
  paidAt: Date;
  reference: string | null;
  notes: string | null;
  recordedById: string | null;
  voidedAt: Date | null;
  createdAt: Date;
}

export interface NewPayment {
  amountMinor: bigint;
  currency: Currency;
  exchangeRateScaled: bigint;
  appliedMinor: bigint;
  method: PaymentMethod;
  paidAt: Date;
  reference: string | null;
  notes: string | null;
  recordedById: string;
}

export interface PaymentListQuery {
  invoiceId: string | null;
  clientId: string | null;
  from: Date | null;
  to: Date | null;
  includeVoided: boolean;
  limit: number;
  offset: number;
}

export interface PaymentTotalsQuery {
  from: Date;
  to: Date;
  clientId: string | null;
}

/**
 * One row per client and currency.
 * received = applied amounts of the payments that are not voided, with paidAt inside the period.
 * pending  = total minus active payments, summed over the SENT and PARTIAL invoices issued inside the period.
 */
export interface PaymentTotalsRow {
  clientId: string;
  clientName: string;
  currency: Currency;
  receivedMinor: bigint;
  pendingMinor: bigint;
}

export interface CurrencyTotals {
  currency: Currency;
  receivedMinor: bigint;
  pendingMinor: bigint;
}

export type RecordPaymentResult =
  | { ok: true; payment: PaymentRecord; invoice: InvoiceRecord }
  | { ok: false; reason: "NOT_FOUND" }
  /** DRAFT or VOID invoice. */
  | { ok: false; reason: "NOT_PAYABLE"; status: InvoiceStatus }
  /** The amount is above the remaining balance; a PAID invoice has remaining 0. */
  | { ok: false; reason: "OVERPAYMENT"; remainingMinor: bigint };

export type VoidPaymentResult =
  | { ok: true; payment: PaymentRecord; invoice: InvoiceRecord; previousInvoiceStatus: InvoiceStatus }
  | { ok: false; reason: "NOT_FOUND" | "ALREADY_VOID" };

/**
 * Every method takes companyId first and only touches that company's rows.
 * `record` and `voidPayment` run in one transaction that starts with lockInvoice (invoices/prisma-repos),
 * re-derive the invoice status (SENT / PARTIAL / PAID) from the sum of the active payments, and write the
 * given audit entry in the same transaction; `record` sets the entry's entityId to the new payment id.
 * A VOID invoice keeps its status when one of its payments is voided.
 * The Payment table has no void-reason column: the reason lives in the audit row.
 */
export interface PaymentRepo {
  list(companyId: string, query: PaymentListQuery): Promise<Page<PaymentRecord>>;
  find(companyId: string, id: string): Promise<PaymentRecord | null>;
  record(companyId: string, invoiceId: string, input: NewPayment, audit: AuditEntry): Promise<RecordPaymentResult>;
  voidPayment(companyId: string, id: string, change: { at: Date }, audit: AuditEntry): Promise<VoidPaymentResult>;
  totals(companyId: string, query: PaymentTotalsQuery): Promise<PaymentTotalsRow[]>;
}

export interface PaymentsDeps extends InvoicesDeps {
  readonly payments: PaymentRepo;
}