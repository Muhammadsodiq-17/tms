import type { DocumentType } from "@prisma/client";
import type { PublicDocumentFacts, VerifyDeps } from "./ports";

export type VerifyStatus = "VALID" | "EXPIRED" | "VOIDED";

/** Exactly what the public page may show. Adding a field here is a privacy decision. */
export interface PublicDocumentView {
  type: DocumentType;
  number: string | null;
  status: VerifyStatus;
  expiresOn: string | null;
  companyName: string;
}

const QR_TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const isQrToken = (value: string): boolean => QR_TOKEN.test(value);

const DAY_MS = 86_400_000;

/** A document is valid through the whole expiry day (expiry dates are stored as 00:00 UTC). */
export function isExpiredAt(expiresAt: Date | null, now: Date): boolean {
  return expiresAt !== null && now.getTime() >= expiresAt.getTime() + DAY_MS;
}

/** CMR shows the order's CMR number, TTN the order number, INVOICE the invoice number; other types have no public number. */
function publicNumber(facts: PublicDocumentFacts): string | null {
  if (facts.type === "CMR") return facts.orderCmrNumber;
  if (facts.type === "TTN") return facts.orderNumber;
  if (facts.type === "INVOICE") return facts.invoiceNumber;
  return null;
}

export function toPublicView(facts: PublicDocumentFacts, now: Date): PublicDocumentView {
  const status: VerifyStatus =
    facts.invoiceStatus === "VOID" ? "VOIDED" : isExpiredAt(facts.expiresAt, now) ? "EXPIRED" : "VALID";
  return {
    type: facts.type,
    number: publicNumber(facts),
    status,
    expiresOn: facts.expiresAt === null ? null : facts.expiresAt.toISOString().slice(0, 10),
    companyName: facts.companyName,
  };
}

/** Null for a malformed token (no database call) and for an unknown or deleted document. */
export async function lookupPublicView(deps: VerifyDeps, qrToken: string): Promise<PublicDocumentView | null> {
  if (!isQrToken(qrToken)) return null;
  const facts = await deps.files.findPublicFacts(qrToken);
  return facts === null ? null : toPublicView(facts, deps.now());
}
