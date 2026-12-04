import type { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { formatInvoiceNumber, reserveInvoiceNumber } from "./numbering";

interface UpdateArgs {
  where: { id: string };
  data: { nextInvoiceNumber: { increment: number } };
  select: { nextInvoiceNumber: true };
}

function fakeTx(startAt: number): { tx: Prisma.TransactionClient; calls: UpdateArgs[] } {
  let next = startAt;
  const calls: UpdateArgs[] = [];
  const tx = {
    company: {
      async update(args: UpdateArgs): Promise<{ nextInvoiceNumber: number }> {
        calls.push(args);
        next += args.data.nextInvoiceNumber.increment;
        return { nextInvoiceNumber: next };
      },
    },
  };
  return { tx: tx as unknown as Prisma.TransactionClient, calls };
}

describe("formatInvoiceNumber", () => {
  it("pads to six digits and keeps longer sequences whole", () => {
    expect(formatInvoiceNumber(2026, 1)).toBe("INV-2026-000001");
    expect(formatInvoiceNumber(2026, 123_456)).toBe("INV-2026-123456");
    expect(formatInvoiceNumber(2026, 1_234_567)).toBe("INV-2026-1234567");
  });
});

describe("reserveInvoiceNumber", () => {
  it("hands out the current counter value and moves the counter by one", async () => {
    const { tx, calls } = fakeTx(1);
    expect(await reserveInvoiceNumber(tx, "company_a", 2026)).toBe("INV-2026-000001");
    expect(calls).toEqual([
      { where: { id: "company_a" }, data: { nextInvoiceNumber: { increment: 1 } }, select: { nextInvoiceNumber: true } },
    ]);
  });

  it("gives consecutive numbers and keeps counting across years", async () => {
    const { tx } = fakeTx(7);
    expect(await reserveInvoiceNumber(tx, "company_a", 2026)).toBe("INV-2026-000007");
    expect(await reserveInvoiceNumber(tx, "company_a", 2026)).toBe("INV-2026-000008");
    expect(await reserveInvoiceNumber(tx, "company_a", 2027)).toBe("INV-2027-000009");
  });

  it("counts per company", async () => {
    const a = fakeTx(1);
    const b = fakeTx(1);
    await reserveInvoiceNumber(a.tx, "company_a", 2026);
    await reserveInvoiceNumber(a.tx, "company_a", 2026);
    expect(await reserveInvoiceNumber(b.tx, "company_b", 2026)).toBe("INV-2026-000001");
    expect(b.calls[0]?.where.id).toBe("company_b");
  });

  it.each([1999, 10_000, 2026.5, Number.NaN])("rejects year %s without touching the counter", async (year) => {
    const { tx, calls } = fakeTx(1);
    await expect(reserveInvoiceNumber(tx, "company_a", year)).rejects.toThrow("year out of range");
    expect(calls).toHaveLength(0);
  });
});