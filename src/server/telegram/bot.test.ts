import { describe, expect, it } from "vitest";
import type { DriverTarget } from "@/lib/driver/sharing";
import { hashToken } from "@/server/auth/session";
import { createMemoryLimiter } from "@/server/notifications/rate-limit";
import { APP_URL, createNotifyWorld, NOW, sessionRequest } from "@/server/notifications/testing";
import type { OrderRecord } from "@/server/orders/ports";
import { handleBotMessage } from "./bot";
import { botText } from "./bot-messages";
import { handleLinkAction, handleLinkStatus } from "./link";
import type { ClaimResult, TelegramDeps, TelegramRepo } from "./ports";
import { createStubTelegramProvider } from "./stub";
import { handleWebhook } from "./webhook";

interface StoredLink {
  companyId: string;
  userId: string;
  chatId: string | null;
  codeHash: string | null;
  expiresAt: Date | null;
}

function setup(options: { limit?: number } = {}) {
  const world = createNotifyWorld();
  world.users.push({
    id: "driver-b",
    companyId: "company-b",
    role: "DRIVER",
    status: "ACTIVE",
    fullName: "driver-b",
    phone: null,
    email: null,
    locale: "ru",
    inviteExpiresAt: null,
  });
  const order = (id: string, companyId: string, driverId: string, number: string) =>
    ({
      id,
      companyId,
      driverId,
      vehicleId: null,
      number,
      status: "ASSIGNED",
      originCity: "Toshkent",
      destinationCity: "Samarqand",
      cargoDescription: "Un",
      weightKg: 500,
      plannedPickupAt: NOW,
      actualDeliveryAt: null,
    }) as unknown as OrderRecord;
  const orders = [order("order-a", "company-a", "drv-a", "TMS-A1"), order("order-b", "company-b", "drv-b", "TMS-B1")];
  const links: StoredLink[] = [];
  const moves: Array<{ companyId: string; orderId: string; target: DriverTarget }> = [];
  const flags = { failMove: false };

  const repo: TelegramRepo = {
    async saveCode(companyId, userId, codeHash, expiresAt) {
      const found = links.find((link) => link.companyId === companyId && link.userId === userId);
      if (found === undefined) links.push({ companyId, userId, chatId: null, codeHash, expiresAt });
      else Object.assign(found, { codeHash, expiresAt });
    },
    async status(companyId, userId, now) {
      const found = links.find((link) => link.companyId === companyId && link.userId === userId);
      if (found === undefined) return { linked: false, pending: false };
      return {
        linked: found.chatId !== null,
        pending: found.codeHash !== null && found.expiresAt !== null && found.expiresAt > now,
      };
    },
    async unlink(companyId, userId) {
      const found = links.filter((link) => link.companyId === companyId && link.userId === userId);
      for (const link of found) Object.assign(link, { chatId: null, codeHash: null, expiresAt: null });
      return found.length;
    },
    async claim(codeHash, chatId, now): Promise<ClaimResult> {
      const found = links.find((link) => link.codeHash === codeHash && link.expiresAt !== null && link.expiresAt > now);
      if (found === undefined) return { ok: false, reason: "INVALID" };
      Object.assign(found, { chatId, codeHash: null, expiresAt: null });
      return { ok: true, companyId: found.companyId, userId: found.userId };
    },
    async linksByChat(chatId) {
      return links.filter((link) => link.chatId === chatId).map(({ companyId, userId }) => ({ companyId, userId }));
    },
  };

  const telegram = createStubTelegramProvider({ webhookOpen: true });
  const deps: TelegramDeps = {
    sessions: world.deps.sessions,
    users: world.deps.users,
    engine: world.deps.engine,
    appUrl: APP_URL,
    now: world.deps.now,
    orders: {
      find: async (companyId, id) => orders.find((item) => item.companyId === companyId && item.id === id) ?? null,
      list: async (companyId, query) => {
        const items = orders.filter(
          (item) => item.companyId === companyId && item.driverId === query.driverId && item.status === query.status,
        );
        return { items, total: items.length };
      },
    },
    drivers: {
      findByUserId: async (companyId, userId) =>
        companyId === "company-a" && userId === "driver-a"
          ? { id: "drv-a" }
          : companyId === "company-b" && userId === "driver-b"
            ? { id: "drv-b" }
            : null,
    },
    repo,
    telegram,
    limiter: createMemoryLimiter(options.limit ?? 1000, 60_000, () => NOW.getTime()),
    async moveStatus(actor, orderId, target) {
      if (flags.failMove) throw new Error("boom");
      moves.push({ companyId: actor.companyId, orderId, target });
      const found = orders.find((item) => item.companyId === actor.companyId && item.id === orderId);
      if (found !== undefined) found.status = target;
    },
  };

  const lastReply = () => telegram.sent.at(-1)?.text;
  const say = async (chatId: string, text: string) => handleBotMessage(deps, { chatId, text });
  const issueCode = async (userId: string): Promise<string> => {
    const response = await handleLinkAction(sessionRequest(userId, "/api/telegram/link", { body: { action: "create" } }), deps);
    return ((await response.json()) as { code: string }).code;
  };
  const link = async (userId: string, chatId: string) => say(chatId, `/start ${await issueCode(userId)}`);
  return { world, deps, links, moves, flags, telegram, lastReply, say, issueCode, link };
}

describe("link codes", () => {
  it("stores only the hash, shows the code once and keeps companies apart", async () => {
    const t = setup();
    const response = await handleLinkAction(sessionRequest("owner-a", "/x", { body: { action: "create" } }), t.deps);
    expect(response.status).toBe(201);
    const { code } = (await response.json()) as { code: string };
    expect(code).toMatch(/^[A-HJKMNP-Z2-9]{10}$/);
    expect(t.links[0].codeHash).toBe(hashToken(code));
    expect(JSON.stringify(t.links)).not.toContain(code);

    const status = await handleLinkStatus(sessionRequest("owner-a", "/x"), t.deps);
    expect(await status.text()).toBe(JSON.stringify({ linked: false, pending: true }));

    const other = await handleLinkStatus(sessionRequest("owner-b", "/x"), t.deps);
    expect(await other.json()).toEqual({ linked: false, pending: false });
    const foreignUnlink = await handleLinkAction(sessionRequest("owner-b", "/x", { body: { action: "unlink" } }), t.deps);
    expect(await foreignUnlink.json()).toEqual({ removed: 0 });
    expect(t.links[0].codeHash).not.toBeNull();
  });

  it("binds a chat once and refuses a replay, an expired code and rubbish", async () => {
    const t = setup();
    const code = await t.issueCode("driver-a");
    await t.say("chat-1", `/start ${code}`);
    expect(t.lastReply()).toBe(botText("uz", "linked"));
    expect(t.links[0]).toMatchObject({ chatId: "chat-1", codeHash: null });

    await t.say("chat-2", `/start ${code}`);
    expect(t.lastReply()).toBe(botText("uz", "invalidCode"));
    expect(t.links.some((item) => item.chatId === "chat-2")).toBe(false);

    const second = await t.issueCode("owner-a");
    t.links.find((item) => item.userId === "owner-a")!.expiresAt = new Date(NOW.getTime() - 1);
    await t.say("chat-3", second);
    expect(t.lastReply()).toBe(botText("uz", "invalidCode"));

    await t.say("chat-4", "/start nope");
    expect(t.lastReply()).toBe(botText("uz", "invalidCode"));
  });
});

describe("driver commands", () => {
  it("shows a driver only their own company's order", async () => {
    const t = setup();
    await t.link("driver-a", "chat-a");
    await t.link("driver-b", "chat-b");
    await t.say("chat-a", "/order");
    expect(t.lastReply()).toContain("TMS-A1");
    expect(t.lastReply()).not.toContain("TMS-B1");
    await t.say("chat-b", "/order");
    expect(t.lastReply()).toContain("TMS-B1");
    expect(t.lastReply()).not.toContain("TMS-A1");
  });

  it("moves the order one step at a time through the orders module", async () => {
    const t = setup();
    await t.link("driver-a", "chat-a");
    await t.say("chat-a", "/transit");
    expect(t.lastReply()).toContain("Biriktirilgan");
    expect(t.moves).toHaveLength(0);

    await t.say("chat-a", "/loading");
    await t.say("chat-a", "/transit");
    expect(t.moves).toEqual([
      { companyId: "company-a", orderId: "order-a", target: "LOADING" },
      { companyId: "company-a", orderId: "order-a", target: "IN_TRANSIT" },
    ]);
    await t.say("chat-a", "/transit");
    expect(t.moves).toHaveLength(2);
  });

  it("reports a failed move", async () => {
    const t = setup();
    await t.link("driver-a", "chat-a");
    t.flags.failMove = true;
    await t.say("chat-a", "/loading");
    expect(t.lastReply()).toBe(botText("uz", "failed"));
  });

  it("refuses non-drivers, unlinked chats, blocked users and chats linked twice", async () => {
    const t = setup();
    await t.link("owner-a", "chat-o");
    await t.say("chat-o", "/order");
    expect(t.lastReply()).toBe(botText("uz", "driverOnly"));
    await t.say("chat-o", "/loading");
    expect(t.lastReply()).toBe(botText("uz", "driverOnly"));

    await t.say("stranger", "/loading");
    expect(t.lastReply()).toBe(botText("uz", "notLinked"));

    t.links.push({ companyId: "company-a", userId: "blocked-a", chatId: "chat-x", codeHash: null, expiresAt: null });
    await t.say("chat-x", "/order");
    expect(t.lastReply()).toBe(botText("uz", "notLinked"));

    t.links.push(
      { companyId: "company-a", userId: "driver-a", chatId: "dup", codeHash: null, expiresAt: null },
      { companyId: "company-b", userId: "driver-b", chatId: "dup", codeHash: null, expiresAt: null },
    );
    await t.say("dup", "/loading");
    expect(t.lastReply()).toBe(botText("uz", "ambiguous"));
    expect(t.moves).toHaveLength(0);
  });

  it("answers in the user's language", async () => {
    const t = setup();
    await t.link("driver-b", "chat-b");
    await t.say("chat-b", "/help");
    expect(t.lastReply()).toBe(botText("ru", "help"));
  });
});

describe("webhook", () => {
  const post = (body: unknown) =>
    new Request(`${APP_URL}/api/telegram/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  it("stays closed unless the provider verifies the request", async () => {
    const t = setup();
    const closed = { ...t.deps, telegram: createStubTelegramProvider() };
    expect((await handleWebhook(post({ chatId: "c", text: "/help" }), closed)).status).toBe(403);
    expect(closed.telegram.sent).toHaveLength(0);
  });

  it("handles a message, ignores unknown shapes and limits each chat", async () => {
    const t = setup({ limit: 1 });
    expect((await handleWebhook(post({ chatId: "c1", text: "/help" }), t.deps)).status).toBe(200);
    expect(t.lastReply()).toBe(botText("uz", "notLinked"));
    expect((await handleWebhook(post({ chatId: "c1", text: "/help" }), t.deps)).status).toBe(200);
    expect(t.telegram.sent).toHaveLength(1);
    expect((await handleWebhook(post({ nonsense: true }), t.deps)).status).toBe(200);
    expect(t.telegram.sent).toHaveLength(1);
  });
});