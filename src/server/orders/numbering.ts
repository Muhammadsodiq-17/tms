import type { Prisma } from "@prisma/client";

export function formatOrderNumber(year: number, sequence: number): string {
  return `${year}-${String(sequence).padStart(6, "0")}`;
}

/**
 * Reserves `count` consecutive numbers for a company inside the caller's transaction. The UPDATE takes the
 * company row lock, so concurrent transactions queue up and can never receive the same number; a rolled
 * back transaction gives its numbers back. (Dependency-free so scripts/check-numbering.ts can run it.)
 */
export async function reserveOrderNumbers(
  tx: Prisma.TransactionClient,
  companyId: string,
  count: number,
  year: number,
): Promise<string[]> {
  if (!Number.isInteger(count) || count < 1) throw new Error("count must be a positive integer");
  const { nextOrderNumber } = await tx.company.update({
    where: { id: companyId },
    data: { nextOrderNumber: { increment: count } },
    select: { nextOrderNumber: true },
  });
  const first = nextOrderNumber - count;
  return Array.from({ length: count }, (_, index) => formatOrderNumber(year, first + index));
}