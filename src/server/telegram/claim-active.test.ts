import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { handleBotMessage } from "./bot";
import { botText } from "./bot-messages";
import type { TelegramDeps } from "./ports";
import { createPrismaTelegramRepo } from "./prisma-repo";
import { createStubTelegramProvider } from "./stub";

const NOW = new Date("2026-12-19T10:00:00.000Z");
const CODE = "ABCDEFGHJK";

interface State {
  company: { isActive: boolean; deletedAt: Date | null };
  user: { status: string };
}

/** Small stand-ins for the tables: each applies the conditions the repository asks for. */
function setup(overrides: Partial<State> = {}) {
  const state: State = { company: { isActive: true, deletedAt: null }, user: { status: "ACTIVE" }, ...overrides };
  const updateMany = vi.fn(async () => ({ count: 1 }));
  const db = {
    telegramLink: { findFirst: async () => ({ id: "l1", companyId: "c1", userId: "u1" }), updateMany },
    company: {
      findFirst: async ({ where }: { where: { id: string; isActive: boolean; deletedAt: null } }) =>
        where.id === "c1" && state.company.isActive === where.isActive && state.company.deletedAt === where.deletedAt
          ? { id: "c1" }
          : null,
    },
    user: {
      findFirst: async ({ where }: { where: { id: string; companyId: string; status: string } }) =>
        where.id === "u1" && where.companyId === "c1" && state.user.status === where.status ? { id: "u1" } : null,
    },
  } as unknown as PrismaClient;
  return { repo: createPrismaTelegramRepo(db), updateMany };
}

describe("claiming a telegram link code", () => {
  it("links the chat of an active user of an active company", async () => {
    const { repo, updateMany } = setup();
    expect(await repo.claim("hash", "7", NOW)).toEqual({ ok: true, companyId: "c1", userId: "u1" });
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ chatId: "7" }) }));
  });

  it.each([
    ["an inactive (blocked) company", { company: { isActive: false, deletedAt: null } }],
    ["a deleted company", { company: { isActive: true, deletedAt: NOW } }],
    ["a blocked user", { user: { status: "BLOCKED" } }],
    ["a user who has not accepted the invitation yet", { user: { status: "PENDING" } }],
  ])("refuses the code of %s and links nothing", async (_label, overrides) => {
    const { repo, updateMany } = setup(overrides);
    expect(await repo.claim("hash", "7", NOW)).toEqual({ ok: false, reason: "INACTIVE" });
    expect(updateMany).not.toHaveBeenCalled();
  });
});

describe("the bot", () => {
  it("answers like for any other bad code and does not say the chat is linked", async () => {
    const telegram = createStubTelegramProvider();
    const deps = {
      telegram,
      now: () => NOW,
      users: { findById: async () => null },
      repo: { claim: async () => ({ ok: false, reason: "INACTIVE" }) },
    } as unknown as TelegramDeps;
    await handleBotMessage(deps, { chatId: "7", text: `/start ${CODE}` });
    expect(telegram.sent.map((message) => message.text)).toEqual([botText("uz", "invalidCode")]);
  });
});