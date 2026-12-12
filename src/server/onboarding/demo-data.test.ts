import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/server/http";
import { demoIds, removeDemoData } from "./demo-data";
import { getOnboardingStatus } from "./service";

function fakeDb(realOrders: number) {
  const deleted: Array<{ model: string; where: unknown }> = [];
  const model = (name: string) => ({
    count: async () => realOrders,
    deleteMany: async ({ where }: { where: unknown }) => {
      deleted.push({ model: name, where });
      return { count: 1 };
    },
  });
  const tx = { order: model("order"), client: model("client"), vehicle: model("vehicle"), driver: model("driver") };
  const db = { $transaction: async (run: (client: typeof tx) => Promise<unknown>) => run(tx) };
  return { db: db as unknown as PrismaClient, deleted };
}

describe("removeDemoData", () => {
  it("deletes only this company's demo records, order first", async () => {
    const { db, deleted } = fakeDb(0);
    const ids = demoIds("c1");

    expect(await removeDemoData(db, "c1")).toEqual({ removed: 4 });
    expect(deleted).toEqual(
      (["order", "client", "vehicle", "driver"] as const).map((model) => ({
        model,
        where: { id: ids[model], companyId: "c1" },
      })),
    );
  });

  it("deletes nothing while a real order uses a demo record", async () => {
    const { db, deleted } = fakeDb(1);

    await expect(removeDemoData(db, "c1")).rejects.toBeInstanceOf(ApiError);
    expect(deleted).toEqual([]);
  });
});

describe("getOnboardingStatus", () => {
  it("does not count demo records as done steps", async () => {
    const onlyDemo = { count: async ({ where }: { where: { id: unknown } }) => (typeof where.id === "string" ? 1 : 0) };
    const db = { vehicle: onlyDemo, driver: onlyDemo, client: onlyDemo, order: onlyDemo };

    const status = await getOnboardingStatus(db as unknown as PrismaClient, "c1");
    expect(status.hasDemo).toBe(true);
    expect(status.steps.every((step) => !step.done)).toBe(true);
  });
});