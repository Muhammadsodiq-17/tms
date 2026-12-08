import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { createPrismaTelegramRepo } from "./prisma-repo";

const now = new Date("2026-12-07T05:00:00.000Z");

function recordingDb() {
  const calls: Array<{ name: string; args: unknown }> = [];
  const model = new Proxy(
    {},
    {
      get: (_target, method: string) => async (args: unknown) => {
        calls.push({ name: `telegramLink.${method}`, args });
        if (method === "findMany") return [];
        if (method === "findFirst") return null;
        return { count: 1 };
      },
    },
  );
  return { db: { telegramLink: model } as unknown as PrismaClient, calls };
}

describe("Prisma Telegram repository", () => {
  it("scopes every company method by companyId and userId", async () => {
    const { db, calls } = recordingDb();
    const repo = createPrismaTelegramRepo(db);
    await repo.saveCode("company-a", "user-1", "hash", now);
    await repo.status("company-a", "user-1", now);
    await repo.unlink("company-a", "user-1");
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const call of calls) {
      expect(JSON.stringify(call.args), call.name).toContain('"companyId":"company-a"');
      expect(JSON.stringify(call.args), call.name).toContain('"userId":"user-1"');
    }
  });

  it("claims a code only while it is unexpired and still set", async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const findFirst = vi.fn(async () => ({ id: "l1", companyId: "company-a", userId: "user-1" }));
    const repo = createPrismaTelegramRepo({ telegramLink: { findFirst, updateMany } } as unknown as PrismaClient);

    expect(await repo.claim("hash", "chat-1", now)).toEqual({ ok: true, companyId: "company-a", userId: "user-1" });
    expect(JSON.stringify(findFirst.mock.calls[0])).toContain('"linkTokenExpiresAt":{"gt"');
    const update = JSON.stringify(updateMany.mock.calls[0]);
    expect(update).toContain('"companyId":"company-a"');
    expect(update).toContain('"linkTokenHash":"hash"');
    expect(update).toContain('"linkTokenHash":null');

    updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await repo.claim("hash", "chat-1", now)).toEqual({ ok: false, reason: "INVALID" });
    findFirst.mockResolvedValueOnce(null as never);
    expect(await repo.claim("nope", "chat-1", now)).toEqual({ ok: false, reason: "INVALID" });
  });
});