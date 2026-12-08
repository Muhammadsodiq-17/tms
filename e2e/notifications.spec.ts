import { createHash, randomBytes, randomInt } from "node:crypto";
import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { Redis } from "ioredis";
import { SESSION_COOKIE } from "../src/lib/auth-paths";
import { servicesReachable } from "./helpers/services";

const E2E_DATABASE_URL = "postgresql://e2e:e2e@localhost:5432/yolnoma_e2e";
const E2E_REDIS_URL = "redis://localhost:6379";

test.describe("without a session", () => {
  test("the APIs refuse anonymous callers", async ({ request }) => {
    for (const path of ["/api/notifications", "/api/notifications/preferences", "/api/reminders", "/api/telegram/link"]) {
      expect((await request.get(path)).status(), path).toBe(401);
    }
  });

  test("the Telegram webhook is closed in stub mode", async ({ request }) => {
    const response = await request.post("/api/telegram/webhook", { data: { chatId: "1", text: "/help" } });
    expect(response.status()).toBe(403);
  });

  test("the push worker file is public", async ({ request }) => {
    expect((await request.get("/push/sw.js")).status()).toBe(200);
  });

  test("the settings page needs a session", async ({ page }) => {
    await page.goto("/settings/notifications");
    expect(new URL(page.url()).pathname).not.toBe("/settings/notifications");
  });
});

test.describe("with a session", () => {
  let db: PrismaClient | undefined;
  let redis: Redis | undefined;

  test.beforeAll(async () => {
    if (!(await servicesReachable())) {
      test.skip(true, "needs postgres and redis: run npm run db:up");
    }
    db = new PrismaClient({ datasourceUrl: E2E_DATABASE_URL });
    redis = new Redis(E2E_REDIS_URL);
  });

  test.afterAll(async () => {
    await db?.$disconnect();
    redis?.disconnect();
  });

  async function seedOwner(prisma: PrismaClient, store: Redis, suffix: string) {
    const phone = `+99890${randomInt(1_000_000, 9_999_999)}`;
    const { id: companyId } = await prisma.company.create({ data: { name: `E2E ${suffix}` } });
    const user = await prisma.user.create({
      data: { companyId, role: "OWNER", status: "ACTIVE", fullName: "E2E Owner", phone },
    });
    const token = randomBytes(32).toString("base64url");
    await store.set(
      `session:${createHash("sha256").update(token).digest("hex")}`,
      JSON.stringify({ userId: user.id, createdAt: new Date().toISOString() }),
      "EX",
      600,
    );
    return { companyId, userId: user.id, token };
  }

  test("toggle a channel, read the list and mark it read", async ({ page, context, baseURL }) => {
    const prisma = db;
    const store = redis;
    if (prisma === undefined || store === undefined) throw new Error("services are not connected");

    const suffix = randomBytes(4).toString("hex");
    const mine = await seedOwner(prisma, store, suffix);
    const other = await seedOwner(prisma, store, `${suffix}-other`);
    await prisma.notification.create({
      data: { companyId: mine.companyId, userId: mine.userId, channel: "IN_APP", type: "T", title: `MINE-${suffix}`, body: "b" },
    });
    await prisma.notification.create({
      data: { companyId: other.companyId, userId: other.userId, channel: "IN_APP", type: "T", title: `OTHER-${suffix}`, body: "b" },
    });

    await context.addCookies([{ name: SESSION_COOKIE, value: mine.token, url: baseURL ?? "" }]);
    await page.goto("/settings/notifications");

    const sms = page.getByTestId("toggle-SMS");
    await expect(sms).toBeEnabled();
    await sms.check();
    await expect
      .poll(async () =>
        (await prisma.notificationPreference.findFirst({ where: { companyId: mine.companyId, userId: mine.userId, channel: "SMS" } }))
          ?.enabled,
      )
      .toBe(true);
    await expect(page.getByTestId("toggle-IN_APP")).toBeChecked();

    const list = await page.evaluate(async () => (await fetch("/api/notifications")).text());
    expect(list).toContain(`MINE-${suffix}`);
    expect(list).not.toContain(`OTHER-${suffix}`);

    const marked = await page.evaluate(async () => {
      const response = await fetch("/api/notifications", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ all: true }),
      });
      return response.json();
    });
    expect(marked).toEqual({ updated: 1 });
    expect(await prisma.notification.count({ where: { companyId: other.companyId, readAt: null } })).toBe(1);

    await page.getByRole("button", { name: /Ulash kodini olish|Get a link code|Получить код привязки/ }).click();
    await expect(page.getByTestId("telegram-code")).toHaveText(/^[A-HJKMNP-Z2-9]{10}$/);
    expect(await prisma.telegramLink.count({ where: { companyId: mine.companyId, linkTokenHash: { not: null } } })).toBe(1);
  });
});