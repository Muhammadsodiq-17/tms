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
    for (const path of ["/api/currency/rates", "/api/currency/history"]) {
      expect((await request.get(path)).status(), path).toBe(401);
    }
  });

  test("the settings page needs a session", async ({ page }) => {
    await page.goto("/settings/currency");
    expect(new URL(page.url()).pathname).not.toBe("/settings/currency");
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

  test("set a rate, see it in the history, and never see another company's rate", async ({ page, context, baseURL }) => {
    const prisma = db;
    const store = redis;
    if (prisma === undefined || store === undefined) throw new Error("services are not connected");

    const suffix = randomBytes(4).toString("hex");
    const mine = await seedOwner(prisma, store, suffix);
    const other = await seedOwner(prisma, store, `${suffix}-other`);
    await prisma.exchangeRate.create({ data: { companyId: other.companyId, currency: "USD", rateScaled: 5_555_500_000n } });

    await context.addCookies([{ name: SESSION_COOKIE, value: mine.token, url: baseURL ?? "" }]);
    await page.goto("/settings/currency");

    await expect(page.getByTestId("base-currency")).toHaveText("UZS");
    const input = page.getByTestId("rate-input-USD");
    await expect(input).toBeEnabled();
    await expect(input).toHaveValue("");
    await input.fill("12650.5");
    await page.getByTestId("rate-save-USD").click();

    await expect
      .poll(async () => (await prisma.exchangeRate.findFirst({ where: { companyId: mine.companyId, currency: "USD" } }))?.rateScaled)
      .toBe(12_650_500_000n);
    await expect(input).toHaveValue("12650.50");

    const history = await prisma.exchangeRateHistory.findMany({ where: { companyId: mine.companyId } });
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ currency: "USD", oldRateScaled: null, newRateScaled: 12_650_500_000n, changedById: mine.userId });

    await page.getByTestId("history-toggle").click();
    await expect(page.getByTestId("history-list")).toContainText("12650.50");

    const text = await page.evaluate(async () => (await fetch("/api/currency/rates")).text());
    expect(text).not.toContain("5555.50");
    expect(text).not.toContain("5555500000");
    expect(await prisma.exchangeRate.count({ where: { companyId: other.companyId } })).toBe(1);
  });
});