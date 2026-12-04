import type { Currency, InvoiceStatus, Role } from "@prisma/client";
import type { Page } from "@/server/domain/ports";
import type { OrdersDeps } from "@/server/orders/ports";
import type { AuditEntry } from "@/server/ports";

export interface InvoiceItemRecord {
  id: string;
  orderId: string | null;
  description: string;
  quantity: number;
  unitPriceMinor: bigint;
  totalMinor: bigint;
  sortOrder: number;
}

export interface InvoiceSummary {
  id: string;
  companyId: string;
  number: string;
  clientId: string;
  clientName: string;
  status: InvoiceStatus;
  currency: Currency;
  /** Invoice currency -> company base currency, scale 1_000_000. Refreshed when the invoice is sent. */
  exchangeRateScaled: bigint;
  issueDate: Date;
  dueDate: Date | null;
  subtotalMinor: bigint;
  taxRateBps: number;
  taxMinor: bigint;
  totalMinor: bigint;
  /** Sum of the applied amounts of the payments that are not voided, in the invoice currency. */
  paidMinor: bigint;
  notes: string | null;
  sentAt: Date | null;
  voidedAt: Date | null;
  createdAt: Date;
}

export interface InvoiceRecord extends InvoiceSummary {
  items: InvoiceItemRecord[];
}

export type InvoiceItemInput =
  | { kind: "order"; orderId: string }
  | { kind: "line"; description: string; quantity: number; unitPriceMinor: bigint };

export interface InvoiceFields {
  clientId: string;
  currency: Currency;
  issueDate: Date;
  dueDate: Date | null;
  taxRateBps: number;
  notes: string | null;
  items: InvoiceItemInput[];
}

/** Only DRAFT invoices can be patched. Giving `items` replaces all of them. */
export type InvoicePatch = Partial<InvoiceFields>;

export interface NewInvoiceItem {
  orderId: string | null;
  description: string;
  quantity: number;
  unitPriceMinor: bigint;
  totalMinor: bigint;
  sortOrder: number;
}

/** A fully validated and priced invoice body, ready to be stored. */
export interface InvoiceContent {
  clientId: string;
  currency: Currency;
  exchangeRateScaled: bigint;
  issueDate: Date;
  dueDate: Date | null;
  subtotalMinor: bigint;
  taxRateBps: number;
  taxMinor: bigint;
  totalMinor: bigint;
  notes: string | null;
  items: NewInvoiceItem[];
}

export interface InvoiceListQuery {
  q: string | null;
  status: InvoiceStatus | null;
  clientId: string | null;
  from: Date | null;
  to: Date | null;
  overdueOnly: boolean;
  now: Date;
  limit: number;
  offset: number;
}

export interface InvoicesActor {
  companyId: string;
  userId: string;
  role: Role;
  ip: string | null;
  userAgent: string | null;
}

export type DraftWriteResult =
  | { ok: true; invoice: InvoiceRecord }
  | { ok: false; reason: "NOT_FOUND" | "NOT_DRAFT" };

export type VoidResult =
  | { ok: true; invoice: InvoiceRecord }
  | { ok: false; reason: "NOT_FOUND" | "NOT_VOIDABLE" | "HAS_PAYMENTS" };

/**
 * Every method takes companyId first and only touches that company's rows.
 * Every mutating method writes the given audit entry in the same transaction;
 * `create` sets the entry's entityId to the new invoice id.
 */
export interface InvoiceRepo {
  list(companyId: string, query: InvoiceListQuery): Promise<Page<InvoiceSummary>>;
  find(companyId: string, id: string): Promise<InvoiceRecord | null>;
  /** Reserves the number from Company.nextInvoiceNumber, then inserts the invoice and its items, in one transaction. */
  create(companyId: string, content: InvoiceContent, year: number, audit: AuditEntry): Promise<InvoiceRecord>;
  /** Compare-and-set on status DRAFT; replaces all fields and all items. */
  updateDraft(companyId: string, id: string, content: InvoiceContent, audit: AuditEntry): Promise<DraftWriteResult>;
  /** Compare-and-set DRAFT -> SENT; stamps sentAt and the exchange rate snapshot. */
  markSent(
    companyId: string,
    id: string,
    change: { sentAt: Date; exchangeRateScaled: bigint },
    audit: AuditEntry,
  ): Promise<DraftWriteResult>;
  /** Compare-and-set to VOID from DRAFT, SENT or PARTIAL, and only while no active payment exists (checked under the invoice lock). */
  voidInvoice(companyId: string, id: string, at: Date, audit: AuditEntry): Promise<VoidResult>;
  /** Ids among `orderIds` that sit on a non-VOID invoice, optionally ignoring one invoice. */
  orderIdsOnActiveInvoices(companyId: string, orderIds: readonly string[], excludeInvoiceId: string | null): Promise<string[]>;
  /** The company base currency gives 1_000_000; otherwise the stored ExchangeRate, or null when none exists. */
  exchangeRateSnapshot(companyId: string, currency: Currency): Promise<bigint | null>;
}

export interface InvoicesDeps extends OrdersDeps {
  readonly invoices: InvoiceRepo;
}