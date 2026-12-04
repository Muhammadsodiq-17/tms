import type { Prisma } from "@prisma/client";

export function formatInvoiceNumber(year: number, sequence: number): string {
  return `INV-${year}-${String(sequence).padStart(6, "0")}`;
}

/**
 * Reserves the next invoice number for a company inside the caller's transaction. The UPDATE takes the
 * company row lock, so concurrent transactions queue up and can never receive the same number; a rolled
 * back transaction gives its number back. Same mechanism as orders/numbering.ts, on its own counter
 * (Company.nextInvoiceNumber); the sequence continues across years.
 */
export async function reserveInvoiceNumber(tx: Prisma.TransactionClient, companyId: string, year: number): Promise<string> {
  if (!Number.isInteger(year) || year < 2000 || year > 9999) throw new Error("year out of range");
  const { nextInvoiceNumber } = await tx.company.update({
    where: { id: companyId },
    data: { nextInvoiceNumber: { increment: 1 } },
    select: { nextInvoiceNumber: true },
  });
  return formatInvoiceNumber(year, nextInvoiceNumber - 1);
}