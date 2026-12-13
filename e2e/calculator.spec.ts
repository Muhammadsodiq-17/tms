import { createHash, randomBytes, randomInt } from "node:crypto";
import { expect, test, type BrowserContext } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { Redis } from "ioredis";
import { SESSION_COOKIE } from "../src/lib/auth-paths";
import { PLANS } from "../src/lib/catalog";
import { appMessages } from "../src/lib/i18n/app-messages";
import { servicesReachable } from "./helpers/services";

/*
 * Part 1 needs no database: anonymous visitors are sent to the login page and anonymous API calls get 401.
 * Part 2 seeds its own companies in the e2e database (like fleet.spec.ts) and skips itself unless
 * Postgres and Redis answer on TCP. The foreign-key test needs the schema change of packet 7c-2 pushed to that database.
 */

const E2E_DATABASE_URL = "postgresql://e2e:e2e@localhost:5432/yolnoma_e2e";
const E2E_REDIS_URL = "redis://localhost:6379";
const DAY_MS = 86_400_000;

const LOCALES = ["uz", "ru", "en"] as const;
type MessageKey = keyof (typeof appMessages)["uz"];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Matches a UI message in any locale, so the test does not depend on the user's language. */
function text(key: MessageKey): RegExp {
  return new RegExp(LOCALES.map((locale) => escapeRegExp(appMessages[locale][key])).join("|"));
}

async function signIn(context: BrowserContext, baseURL: string | undefined, token: string) {
  await context.clearCookies();
  await context.addCookies([{ name: SESSION_COOKIE, value: token, url: baseURL ?? "" }]);
}

test.describe("without a session", () => {
  test("the calculator page needs a session", async ({ page }) => {
    await page.goto("/calculator");
    expect(new URL(page.url()).pathname).not.toBe("/calculator");
  });

  test("the calculator API answers 401", async ({ request }) => {
    expect((await request.get("/api/calculator/rate-cards")).status()).toBe(401);
    expect((await request.post("/api/calculator/rate-cards", { data: { name: "X", currency: "UZS", basePriceMinor: "1" } })).status()).toBe(401);
    expect((await request.post("/api/calculator/estimate", { data: { weightKg: 1, distanceKm: "1" } })).status()).toBe(401);
    expect((await request.get("/api/calculator/rate-cards/card_1")).status()).toBe(401);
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
    // Insert-only, exactly like prisma/seed.ts.
    for (const plan of PLANS) await db.plan.upsert({ where: { code: plan.code }, update: {}, create: plan });
  });

  test.afterAll(async () => {
    await db?.$disconnect();
    redis?.disconnect();
  });

  function services(): { prisma: PrismaClient; store: Redis } {
    if (db === undefined || redis === undefined) throw new Error("services are not connected");
    return { prisma: db, store: redis };
  }

  /** A company with an owner, a session and a running trial. */
  async function seedCompany(suffix: string) {
    const { prisma, store } = services();
    const phone = `+99890${randomInt(1_000_000, 9_999_999)}`;
    const { id: companyId } = await prisma.company.create({ data: { name: `E2E calculator ${suffix}` } });
    const user = await prisma.user.create({
      data: { companyId, role: "OWNER", status: "ACTIVE", fullName: "E2E Owner", phone },
    });
    const plan = await prisma.plan.findUniqueOrThrow({ where: { code: "TRIAL" } });
    const now = Date.now();
    await prisma.subscription.create({
      data: {
        companyId,
        planId: plan.id,
        status: "TRIAL",
        trialEndsAt: new Date(now + 14 * DAY_MS),
        currentPeriodStart: new Date(now - DAY_MS),
        currentPeriodEnd: new Date(now + 14 * DAY_MS),
      },
    });
    const token = randomBytes(32).toString("base64url");
    await store.set(
      `session:${createHash("sha256").update(token).digest("hex")}`,
      JSON.stringify({ userId: user.id, createdAt: new Date().toISOString() }),
      "EX",
      600,
    );
    return { companyId, token };
  }

  test("a rate card can be created, used for an estimate and deactivated", async ({ page, context, baseURL }) => {
    const owner = await seedCompany(randomBytes(4).toString("hex"));
    await signIn(context, baseURL, owner.token);

    await page.goto("/calculator");
    await expect(page.locator('[data-ready="true"]').first()).toBeAttached();
    await page.getByTestId("add-rate-card-open").click();
    await page.getByTestId("add-rate-card-name").fill("E2E Tashkent run");
    await page.getByTestId("add-rate-card-basePrice").fill("100000");
    await page.getByTestId("add-rate-card-pricePerKm").fill("5000");
    await page.getByTestId("add-rate-card-pricePerKg").fill("100");
    await page.getByTestId("add-rate-card-submit").click();
    await expect(page.getByTestId("rate-card")).toHaveCount(1);
    await expect(page.getByTestId("rate-card-name")).toHaveText("E2E Tashkent run");

    await expect(page.locator('[data-testid="estimate"][data-ready="true"]')).toBeAttached();
    await page.getByTestId("estimate-weightKg").fill("200");
    await page.getByTestId("estimate-distanceKm").fill("12.5");
    await page.getByTestId("estimate-submit").click();
    // 100 000 + 5 000 x 12.5 + 100 x 200 = 182 500, whatever the grouping or decimals of the locale.
    await expect(page.getByTestId("estimate-total")).toContainText(/182\D{0,3}500/);
    await expect(page.getByTestId("estimate-card")).toContainText("E2E Tashkent run");

    await page.getByRole("button", { name: text("calculator.deactivate") }).click();
    await expect(page.getByTestId("rate-card")).toHaveCount(0);
  });

  test("another company's cards are invisible and never priced", async ({ context, baseURL }) => {
    const suffix = randomBytes(4).toString("hex");
    const mine = await seedCompany(suffix);
    const theirs = await seedCompany(`${suffix}-b`);
    const card = await services().prisma.rateCard.create({
      data: { companyId: theirs.companyId, name: "Theirs", currency: "UZS", basePriceMinor: 100000n },
    });
    await signIn(context, baseURL, mine.token);
    const api = context.request;

    expect((await api.get(`/api/calculator/rate-cards/${card.id}`)).status()).toBe(404);
    expect((await api.patch(`/api/calculator/rate-cards/${card.id}`, { data: { name: "Hijack" } })).status()).toBe(404);
    expect((await api.delete(`/api/calculator/rate-cards/${card.id}`)).status()).toBe(404);

    const listed = (await (await api.get("/api/calculator/rate-cards")).json()) as { total: number };
    expect(listed.total).toBe(0);

    const estimate = await api.post("/api/calculator/estimate", { data: { weightKg: 10, distanceKm: "5" } });
    expect(estimate.status()).toBe(404);
    expect(await estimate.json()).toEqual({ error: { code: "NO_RATE_CARD" } });

    const untouched = await services().prisma.rateCard.findUniqueOrThrow({ where: { id: card.id } });
    expect(untouched.name).toBe("Theirs");
  });

  test("a client that a rate card points at cannot be deleted", async () => {
    const owner = await seedCompany(randomBytes(4).toString("hex"));
    const { prisma } = services();
    const client = await prisma.client.create({ data: { companyId: owner.companyId, name: "E2E client" } });
    const card = await prisma.rateCard.create({
      data: { companyId: owner.companyId, clientId: client.id, name: "Client card", currency: "UZS", basePriceMinor: 100000n },
    });

    // onDelete: NoAction. With SetNull the card would silently become a general card for every client.
    await expect(prisma.client.delete({ where: { id: client.id } })).rejects.toThrow();
    const after = await prisma.rateCard.findUniqueOrThrow({ where: { id: card.id } });
    expect(after.clientId).toBe(client.id);
  });
});