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

interface ClaimState {
  company: { isActive: boolean; deletedAt: Date | null };
  user: { status: string };
}

const ACTIVE: ClaimState = { company: { isActive: true, deletedAt: null }, user: { status: "ACTIVE" } };

/** The tables a claim touches. The company and user tables answer only when the conditions asked for match the state. */
function claimDb(link: object, state: ClaimState = ACTIVE): PrismaClient {
  return {
    telegramLink: link,
    company: {
      findFirst: async ({ where }: { where: { id: string; isActive: boolean; deletedAt: null } }) =>
        where.id === "company-a" && state.company.isActive === where.isActive && state.company.deletedAt === where.deletedAt
          ? { id: where.id }
          : null,
    },
    user: {
      findFirst: async ({ where }: { where: { id: string; companyId: string; status: string } }) =>
        where.id === "user-1" && where.companyId === "company-a" && state.user.status === where.status
          ? { id: where.id }
          : null,
    },
  } as unknown as PrismaClient;
}

function claimRepo(state: ClaimState) {
  const updateMany = vi.fn(async () => ({ count: 1 }));
  const findFirst = vi.fn(async () => ({ id: "l1", companyId: "company-a", userId: "user-1" }));
  return { repo: createPrismaTelegramRepo(claimDb({ findFirst, updateMany }, state)), updateMany };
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
    const repo = createPrismaTelegramRepo(claimDb({ findFirst, updateMany }));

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

  it.each([
    ["an inactive (blocked) company", { isActive: false, deletedAt: null }],
    ["a deleted company", { isActive: true, deletedAt: now }],
  ])("refuses a code of %s and links nothing", async (_label: string, company: ClaimState["company"]) => {
    const { repo, updateMany } = claimRepo({ company, user: { status: "ACTIVE" } });
    expect(await repo.claim("hash", "chat-1", now)).toEqual({ ok: false, reason: "INACTIVE" });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ["a blocked user", "BLOCKED"],
    ["a user who has not accepted the invitation yet", "PENDING"],
  ])("refuses a code of %s and links nothing", async (_label: string, status: string) => {
    const { repo, updateMany } = claimRepo({ company: { isActive: true, deletedAt: null }, user: { status } });
    expect(await repo.claim("hash", "chat-1", now)).toEqual({ ok: false, reason: "INACTIVE" });
    expect(updateMany).not.toHaveBeenCalled();
  });
});