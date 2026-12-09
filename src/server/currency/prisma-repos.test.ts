import { Prisma, type PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/server/http";
import { createPrismaCurrencyRepo } from "./prisma-repos";

const NOW = new Date("2026-12-09T04:00:00.000Z");
const json = (value: unknown): string => JSON.stringify(value, (_key, item) => (typeof item === "bigint" ? item.toString() : item));

function recordingDb(existing: { rateScaled: bigint } | null = null) {
  const calls: Array<{ name: string; args: unknown }> = [];
  const model = (name: string) =>
    new Proxy(
      {},
      {
        get: (_target, method: string) => async (args: unknown) => {
          calls.push({ name: `${name}.${method}`, args });
          if (method === "findMany") return [];
          if (method === "findFirst") return name === "company" ? { baseCurrency: "UZS" } : null;
          if (method === "findUnique") {
            return existing === null ? null : { currency: "USD", rateScaled: existing.rateScaled, updatedAt: NOW, updatedBy: null };
          }
          if (method === "upsert") return { currency: "USD", rateScaled: 1n, updatedAt: NOW, updatedBy: { fullName: "User One" } };
          return {};
        },
      },
    );
  const tables = {
    company: model("company"),
    exchangeRate: model("exchangeRate"),
    exchangeRateHistory: model("exchangeRateHistory"),
  };
  const db = { ...tables, $transaction: async (run: (tx: typeof tables) => unknown) => run(tables) };
  return { db: db as unknown as PrismaClient, calls };
}

const input = { currency: "USD" as const, rateScaled: 12_650_500_000n, reason: "bank", userId: "user-1", now: NOW };

describe("Prisma currency repository", () => {
  it("puts the company into every query", async () => {
    const { db, calls } = recordingDb();
    const repo = createPrismaCurrencyRepo(db);
    expect(await repo.baseCurrency("company-a")).toBe("UZS");
    await repo.listRates("company-a");
    await repo.setRate("company-a", input);
    await repo.history("company-a", { currency: "USD", limit: 10, before: NOW });

    expect(calls.map((call) => call.name)).toEqual([
      "company.findFirst",
      "exchangeRate.findMany",
      "exchangeRate.findUnique",
      "exchangeRate.upsert",
      "exchangeRateHistory.create",
      "exchangeRateHistory.findMany",
    ]);
    for (const call of calls) expect(json(call.args), call.name).toContain('"company-a"');
    for (const call of calls.slice(1)) expect(json(call.args), call.name).toContain('"companyId":"company-a"');
  });

  it("writes a history row with the user, the time and both rates", async () => {
    const { db, calls } = recordingDb({ rateScaled: 12_000_000_000n });
    await createPrismaCurrencyRepo(db).setRate("company-a", input);
    const create = calls.find((call) => call.name === "exchangeRateHistory.create");
    expect(JSON.parse(json(create?.args))).toEqual({
      data: {
        companyId: "company-a",
        currency: "USD",
        oldRateScaled: "12000000000",
        newRateScaled: "12650500000",
        reason: "bank",
        changedById: "user-1",
        changedAt: NOW.toISOString(),
      },
    });
    const upsert = calls.find((call) => call.name === "exchangeRate.upsert");
    expect(json(upsert?.args)).toContain('"updatedById":"user-1"');
  });

  it("records no old rate for the first change", async () => {
    const { db, calls } = recordingDb(null);
    await createPrismaCurrencyRepo(db).setRate("company-a", input);
    const create = calls.find((call) => call.name === "exchangeRateHistory.create");
    expect(json(create?.args)).toContain('"oldRateScaled":null');
  });

  it("writes nothing when the rate is unchanged", async () => {
    const { db, calls } = recordingDb({ rateScaled: 12_650_500_000n });
    const result = await createPrismaCurrencyRepo(db).setRate("company-a", input);
    expect(result.changed).toBe(false);
    expect(calls.map((call) => call.name)).toEqual(["exchangeRate.findUnique"]);
  });

  it("turns a parallel-change failure into a 409", async () => {
    const error = new Prisma.PrismaClientKnownRequestError("conflict", { code: "P2034", clientVersion: "6.16.0" });
    const db = { $transaction: async () => { throw error; } } as unknown as PrismaClient;
    await expect(createPrismaCurrencyRepo(db).setRate("company-a", input)).rejects.toBeInstanceOf(ApiError);
  });

  it("only reads the session company's base currency from a non-deleted company", async () => {
    const { db, calls } = recordingDb();
    await createPrismaCurrencyRepo(db).baseCurrency("company-a");
    expect(json(calls[0].args)).toContain('"deletedAt":null');
  });
});