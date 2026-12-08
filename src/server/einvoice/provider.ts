import { createHash } from "node:crypto";
import type { CurrencyCode } from "@/lib/money";

/*
 * E-invoice operator port. The shapes below are ours, not a provider's: no operator documentation
 * has been supplied, so no endpoint, field name or signature format is assumed here. A live
 * adapter is written later, from pasted documentation, behind this same interface.
 */

export type EInvoiceStatus = "PENDING" | "ACCEPTED" | "REJECTED";

export interface EInvoiceParty {
  name: string;
  tin: string | null;
}

export interface EInvoiceLine {
  description: string;
  quantity: number;
  unitPriceMinor: bigint;
  totalMinor: bigint;
}

export interface EInvoiceSubmission {
  companyId: string;
  invoiceId: string;
  number: string;
  issueDate: Date;
  currency: CurrencyCode;
  subtotalMinor: bigint;
  taxMinor: bigint;
  totalMinor: bigint;
  seller: EInvoiceParty;
  buyer: EInvoiceParty;
  items: readonly EInvoiceLine[];
}

export type EInvoiceFailure = "INVALID_INPUT" | "REJECTED" | "UNAVAILABLE";

export type EInvoiceSubmitResult =
  | { ok: true; externalId: string; status: EInvoiceStatus }
  | { ok: false; code: EInvoiceFailure };

export type EInvoiceStatusResult = { ok: true; status: EInvoiceStatus } | { ok: false; code: "NOT_FOUND" | "UNAVAILABLE" };

export interface EInvoiceProvider {
  readonly name: "stub" | "live";
  /** Idempotent: submitting the same company and invoice again returns the same externalId. */
  submit(input: EInvoiceSubmission): Promise<EInvoiceSubmitResult>;
  status(externalId: string): Promise<EInvoiceStatusResult>;
}

export interface StubEInvoiceProvider extends EInvoiceProvider {
  readonly submissions: () => readonly EInvoiceSubmission[];
  /** The next submit or status call fails once with this code. */
  failNext(code: "UNAVAILABLE" | "REJECTED"): void;
  /** Moves a submitted invoice to a new status, as an operator callback would. */
  settle(externalId: string, status: "ACCEPTED" | "REJECTED"): boolean;
}

/** Stable id for a company and invoice; safe to show in logs, reveals nothing. */
export function stubExternalId(companyId: string, invoiceId: string): string {
  return `stub-${createHash("sha256").update(`${companyId}:${invoiceId}`).digest("hex").slice(0, 20)}`;
}

/**
 * Deterministic development stand-in. It makes no network call. A submission is INVALID_INPUT when
 * it has no items, a non-positive total, or totals that do not add up; otherwise it is PENDING
 * until settle() accepts or rejects it.
 */
export function createStubEInvoiceProvider(): StubEInvoiceProvider {
  const sent = new Map<string, { input: EInvoiceSubmission; status: EInvoiceStatus }>();
  let failure: "UNAVAILABLE" | "REJECTED" | null = null;

  const takeFailure = (): "UNAVAILABLE" | "REJECTED" | null => {
    const current = failure;
    failure = null;
    return current;
  };

  const isConsistent = (input: EInvoiceSubmission): boolean => {
    if (input.items.length === 0 || input.totalMinor <= 0n) return false;
    const itemsSum = input.items.reduce((sum, item) => sum + item.totalMinor, 0n);
    return itemsSum === input.subtotalMinor && input.subtotalMinor + input.taxMinor === input.totalMinor;
  };

  return {
    name: "stub",
    async submit(input) {
      const planned = takeFailure();
      if (planned !== null) return { ok: false, code: planned };
      if (!isConsistent(input)) return { ok: false, code: "INVALID_INPUT" };
      const externalId = stubExternalId(input.companyId, input.invoiceId);
      const existing = sent.get(externalId);
      if (existing !== undefined) return { ok: true, externalId, status: existing.status };
      sent.set(externalId, { input, status: "PENDING" });
      return { ok: true, externalId, status: "PENDING" };
    },
    async status(externalId) {
      const planned = takeFailure();
      if (planned === "UNAVAILABLE") return { ok: false, code: "UNAVAILABLE" };
      const entry = sent.get(externalId);
      return entry === undefined ? { ok: false, code: "NOT_FOUND" } : { ok: true, status: entry.status };
    },
    submissions: () => [...sent.values()].map((entry) => entry.input),
    failNext(code) {
      failure = code;
    },
    settle(externalId, status) {
      const entry = sent.get(externalId);
      if (entry === undefined) return false;
      entry.status = status;
      return true;
    },
  };
}

export interface EInvoiceEnv {
  EINVOICE_MODE?: string | undefined;
}

/** EINVOICE_MODE = "stub" (default). "live" is refused until an adapter exists for pasted documentation. */
export function createEInvoiceProvider(env: EInvoiceEnv): EInvoiceProvider {
  const mode = env.EINVOICE_MODE === undefined || env.EINVOICE_MODE === "" ? "stub" : env.EINVOICE_MODE;
  if (mode === "stub") return createStubEInvoiceProvider();
  if (mode === "live") throw new Error("EINVOICE_MODE=live has no adapter yet: it needs the operator's documentation");
  throw new Error(`Unknown EINVOICE_MODE "${mode}"`);
}
