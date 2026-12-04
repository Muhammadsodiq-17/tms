import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { createPrismaGpsRepo } from "./prisma-repo";

function recordingDb() {
  const calls: Array<{ name: string; args: unknown }> = [];
  const model = (name: string) =>
    new Proxy(
      {},
      {
        get: (_target, method: string) => async (args: unknown) => {
          calls.push({ name: `${name}.${method}`, args });
          if (method === "findMany") return [];
          if (method === "findFirst") return null;
          if (method === "aggregate") return { _max: { recordedAt: null } };
          if (method === "count") return 0;
          return { count: 1 };
        },
      },
    );
  const tables = { gpsIntegration: model("gpsIntegration"), gpsPoint: model("gpsPoint"), vehicle: model("vehicle") };
  const db = { ...tables, $transaction: async (run: (tx: typeof tables) => unknown) => run(tables) };
  return { db: db as unknown as PrismaClient, calls };
}

describe("Prisma GPS repository tenant scope", () => {
  it("puts the companyId into every company query", async () => {
    const { db, calls } = recordingDb();
    const repo = createPrismaGpsRepo(db);
    const now = new Date();
    const key = { name: "Tracker", apiKeyHash: "h", apiKeyPrefix: "gps_" };

    await repo.touchKey("company-a", "k", now);
    await repo.activeKey("company-a");
    await repo.createKey("company-a", key);
    await repo.rotateKey("company-a", key, now);
    await repo.revokeKeys("company-a", now);
    await repo.vehiclesByDevice("company-a", ["d"]);
    await repo.recordedTimes("company-a", "d", now, now);
    await repo.latestPositions("company-a");
    await repo.setDevice("company-a", "v", "d");
    await repo.status("company-a");

    expect(calls.length).toBeGreaterThan(10);
    for (const call of calls) {
      expect(JSON.stringify(call.args), call.name).toContain('"companyId":"company-a"');
    }
  });
});