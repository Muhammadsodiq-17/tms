import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { getTour, saveTour } from "./service";

function fakeDb() {
  let row: Record<string, unknown> | null = null;
  const tourProgress = {
    findUnique: async () => row,
    upsert: async ({ create, update }: { create: object; update: object }) => {
      row = row === null ? { lastStep: 0, completedAt: null, dismissedAt: null, ...create } : { ...row, ...update };
    },
  };
  return { tourProgress } as unknown as PrismaClient;
}

const owner = { companyId: "c1", userId: "u1" };

describe("tour progress", () => {
  it("starts at the welcome card and remembers the step", async () => {
    const db = fakeDb();
    expect(await getTour(db, "u1")).toEqual({ step: 0, finished: false });
    await saveTour(db, owner, { action: "step", step: 3 });
    expect(await getTour(db, "u1")).toEqual({ step: 3, finished: false });
  });

  it.each(["complete", "dismiss"] as const)("is finished after %s", async (action) => {
    const db = fakeDb();
    await saveTour(db, owner, { action });
    expect((await getTour(db, "u1")).finished).toBe(true);
  });
});