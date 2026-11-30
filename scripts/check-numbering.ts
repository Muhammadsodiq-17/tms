import { PrismaClient } from "@prisma/client";
import { formatOrderNumber, reserveOrderNumbers } from "../src/server/orders/numbering";

// Proves on the real database that parallel transactions never receive the same order number.
// Usage: npx tsx scripts/check-numbering.ts   (needs DATABASE_URL and a migrated database)
const prisma = new PrismaClient();
const PARALLEL = 40;

async function main(): Promise<void> {
  const company = await prisma.company.create({ data: { name: "numbering-check", baseCurrency: "UZS" } });
  try {
    const batches = await Promise.all(
      Array.from({ length: PARALLEL }, () => prisma.$transaction((tx) => reserveOrderNumbers(tx, company.id, 1, 2026))),
    );
    const numbers = batches.flat().sort();
    const expected = Array.from({ length: PARALLEL }, (_, index) => formatOrderNumber(2026, index + 1));
    if (numbers.join() !== expected.join()) {
      throw new Error(`Numbers are not unique and contiguous:\n${numbers.join(", ")}`);
    }

    const rolledBack = await prisma
      .$transaction(async (tx) => {
        await reserveOrderNumbers(tx, company.id, 5, 2026);
        throw new Error("rollback");
      })
      .catch(() => "rolled back");
    const [next] = await prisma.$transaction((tx) => reserveOrderNumbers(tx, company.id, 1, 2026));
    if (rolledBack !== "rolled back" || next !== formatOrderNumber(2026, PARALLEL + 1)) {
      throw new Error(`A rolled back reservation left a gap: next number is ${next ?? "none"}`);
    }
    console.log(`OK: ${PARALLEL} parallel reservations gave ${PARALLEL} unique, contiguous numbers, and a rollback left no gap.`);
  } finally {
    await prisma.company.delete({ where: { id: company.id } });
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});