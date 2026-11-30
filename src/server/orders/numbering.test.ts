import type { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { createOrdersWorld } from "../../../tests/helpers/orders";
import { formatOrderNumber, reserveOrderNumbers } from "./numbering";

function fakeTx(start: number): Prisma.TransactionClient {
  let next = start;
  const tx = {
    company: {
      update: async (args: { data: { nextOrderNumber: { increment: number } } }) => {
        next += args.data.nextOrderNumber.increment;
        return { nextOrderNumber: next };
      },
    },
  };
  return tx as unknown as Prisma.TransactionClient;
}

describe("order numbers", () => {
  it("are the year plus a zero-padded sequence", () => {
    expect(formatOrderNumber(2026, 1)).toBe("2026-000001");
    expect(formatOrderNumber(2026, 123456)).toBe("2026-123456");
    expect(formatOrderNumber(2027, 1_234_567)).toBe("2027-1234567");
  });

  it("are reserved from the stored counter, one or many at a time", async () => {
    const tx = fakeTx(1);
    expect(await reserveOrderNumbers(tx, "c", 1, 2026)).toEqual(["2026-000001"]);
    expect(await reserveOrderNumbers(tx, "c", 3, 2026)).toEqual(["2026-000002", "2026-000003", "2026-000004"]);
    expect(await reserveOrderNumbers(fakeTx(41), "c", 1, 2027)).toEqual(["2027-000041"]);
  });

  it.each([0, -1, 1.5, Number.NaN])("refuse the count %s", async (count) => {
    await expect(reserveOrderNumbers(fakeTx(1), "c", count, 2026)).rejects.toThrow();
  });

  it("stay unique and gap-free when many orders are created at once", async () => {
    const ow = await createOrdersWorld();
    const a = await ow.setup("A", "+998900000001");
    const created = await Promise.all(Array.from({ length: 25 }, () => ow.create(a)));
    const numbers = created.map((order) => order.number).sort();
    expect(new Set(numbers).size).toBe(25);
    expect(numbers).toEqual(Array.from({ length: 25 }, (_, index) => formatOrderNumber(2026, index + 1)));
  });

  it("count separately per company", async () => {
    const ow = await createOrdersWorld();
    const a = await ow.setup("A", "+998900000001");
    const b = await ow.setup("B", "+998900000002");
    const [firstA, firstB, secondA] = [await ow.create(a), await ow.create(b), await ow.create(a)];
    expect([firstA.number, firstB.number, secondA.number]).toEqual(["2026-000001", "2026-000001", "2026-000002"]);
  });
});