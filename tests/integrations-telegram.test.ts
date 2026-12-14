import { describe, expect, it, vi } from "vitest";
import { parseEnv } from "@/lib/env";
import { checkIntegrations } from "@/server/integrations/health";
import { createMemoryWebhookLog, WEBHOOK_RETENTION_MS } from "@/server/integrations/webhook-log";
import { checkTelegram, createLiveTelegramProvider, SECRET_HEADER } from "@/server/telegram/live";
import type { TelegramDeps } from "@/server/telegram/ports";
import { createTelegramProvider } from "@/server/telegram/provider";
import { handleWebhook } from "@/server/telegram/webhook";

const SECRET = "s".repeat(32);
const TOKEN = "000000:TEST";
const NOW = new Date("2026-12-14T05:00:00.000Z");

const okFetch = () => vi.fn<typeof fetch>(async () => Response.json({ ok: true }));

const request = (body: unknown, secret: string | null = SECRET) =>
  new Request("http://localhost:3000/api/telegram/webhook", {
    method: "POST",
    headers: secret === null ? {} : { [SECRET_HEADER]: secret },
    body: JSON.stringify(body),
  });

const update = (id: number, type = "private") => ({
  update_id: id,
  message: { text: "/help", chat: { id: 42, type } },
});

function world() {
  const fetchImpl = okFetch();
  const linksByChat = vi.fn(async () => []);
  const deps = {
    now: () => NOW,
    telegram: createLiveTelegramProvider({ token: TOKEN, webhookSecret: SECRET, fetchImpl }),
    repo: { linksByChat },
    limiter: { hit: async () => true },
    webhooks: createMemoryWebhookLog(),
  } as unknown as TelegramDeps;
  return { deps, fetchImpl, linksByChat };
}

describe("startup validation", () => {
  const base = {
    DATABASE_URL: "postgresql://localhost:5432/test",
    REDIS_URL: "redis://localhost:6379",
    APP_URL: "http://localhost:3000",
    SESSION_SECRET: "test-only-".padEnd(64, "x"),
  };
  const live = { ...base, TELEGRAM_PROVIDER: "live", TELEGRAM_BOT_TOKEN: TOKEN };

  it("stops when a live provider lacks a secret", () => {
    expect(() => parseEnv({ ...base, TELEGRAM_PROVIDER: "live" })).toThrow(/TELEGRAM_BOT_TOKEN/);
    expect(() => parseEnv({ ...live, NODE_ENV: "production" })).toThrow(/TELEGRAM_WEBHOOK_SECRET/);
  });

  it("accepts complete and stub configurations", () => {
    expect(() => parseEnv({ ...live, NODE_ENV: "production", TELEGRAM_WEBHOOK_SECRET: SECRET })).not.toThrow();
    expect(() => parseEnv({ ...base, NODE_ENV: "production" })).not.toThrow();
  });
});

describe("mode selection and health", () => {
  it("selects stub unless live", () => {
    expect(createTelegramProvider(undefined).name).toBe("stub");
    expect(createTelegramProvider("stub").name).toBe("stub");
    expect(createTelegramProvider("live").name).toBe("live");
  });

  it("uses getMe only and skips stubs", async () => {
    const fetchImpl = okFetch();
    const results = await checkIntegrations(
      { TELEGRAM_PROVIDER: "live" },
      { telegram: () => checkTelegram({ token: TOKEN, fetchImpl }) },
    );
    expect(results.find((item) => item.id === "telegram")?.status).toBe("ok");
    expect(results.find((item) => item.id === "sms")?.status).toBe("skipped");
    expect(String(fetchImpl.mock.calls[0]?.[0])).toMatch(/\/getMe$/);
  });

  it("does not leak the token on failure", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new Error(`boom ${TOKEN}`);
    });
    const provider = createLiveTelegramProvider({ token: TOKEN, fetchImpl });
    await expect(provider.send("42", "hi")).rejects.toThrow(/^TELEGRAM_SEND_FAILED$/);
  });
});

describe("webhook", () => {
  it.each([null, "wrong"])("refuses secret %s", async (secret) => {
    const { deps, fetchImpl } = world();
    expect((await handleWebhook(request(update(1), secret), deps)).status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("handles a replayed update once", async () => {
    const { deps, fetchImpl } = world();
    expect((await handleWebhook(request(update(7)), deps)).status).toBe(200);
    expect((await handleWebhook(request(update(7)), deps)).status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("retries an update that failed", async () => {
    const { deps, fetchImpl, linksByChat } = world();
    linksByChat.mockRejectedValueOnce(new Error("db down"));
    expect((await handleWebhook(request(update(8)), deps)).status).toBe(500);
    expect((await handleWebhook(request(update(8)), deps)).status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("ignores group chats", async () => {
    const { deps, fetchImpl } = world();
    await handleWebhook(request(update(9, "group")), deps);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("webhook log retention", () => {
  it("removes only old rows", async () => {
    const log = createMemoryWebhookLog();
    await log.claim("telegram", "old", new Date(NOW.getTime() - WEBHOOK_RETENTION_MS - 1));
    await log.claim("telegram", "new", NOW);
    expect(await log.purge(NOW)).toBe(1);
  });
});