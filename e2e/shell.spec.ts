import { createHash, randomBytes } from "node:crypto";
import { expect, test, type BrowserContext } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { Redis } from "ioredis";
import { SESSION_COOKIE } from "../src/lib/auth-paths";
import { PLANS } from "../src/lib/catalog";
import { DEMO_COMPANY, DEMO_COMPANY_ID, DEMO_USERS } from "../src/lib/defaults";
import { servicesReachable } from "./helpers/services";

const E2E_DATABASE_URL = "postgresql://e2e:e2e@localhost:5432/yolnoma_e2e";
const E2E_REDIS_URL = "redis://localhost:6379";
const DAY_MS = 86_400_000;

test.describe("app shell for the demo owner", () => {
  test.describe.configure({ mode: "serial" });

  let db: PrismaClient | undefined;
  let redis: Redis | undefined;
  let token = "";

  test.beforeAll(async () => {
    if (!(await servicesReachable())) {
      test.skip(true, "needs postgres and redis: run npm run db:up");
    }
    db = new PrismaClient({ datasourceUrl: E2E_DATABASE_URL });
    redis = new Redis(E2E_REDIS_URL);

    const demo = DEMO_USERS.find((entry) => entry.role === "OWNER");
    if (demo === undefined) throw new Error("the seed has no demo owner");

    // Insert-only, like prisma/seed.ts.
    await db.company.upsert({
      where: { id: DEMO_COMPANY_ID },
      update: {},
      create: { id: DEMO_COMPANY_ID, name: DEMO_COMPANY.name },
    });
    const user = await db.user.upsert({
      where: { phone: demo.phone },
      update: {},
      create: {
        companyId: DEMO_COMPANY_ID,
        role: "OWNER",
        status: "ACTIVE",
        fullName: demo.fullName,
        phone: demo.phone,
      },
    });

    for (const plan of PLANS) await db.plan.upsert({ where: { code: plan.code }, update: {}, create: plan });
    if ((await db.subscription.findFirst({ where: { companyId: DEMO_COMPANY_ID } })) === null) {
      const plan = await db.plan.findUniqueOrThrow({ where: { code: "TRIAL" } });
      const now = Date.now();
      await db.subscription.create({
        data: {
          companyId: DEMO_COMPANY_ID,
          planId: plan.id,
          status: "TRIAL",
          trialEndsAt: new Date(now + 14 * DAY_MS),
          currentPeriodStart: new Date(now),
          currentPeriodEnd: new Date(now + 14 * DAY_MS),
        },
      });
    }

    token = randomBytes(32).toString("base64url");
    await redis.set(
      `session:${createHash("sha256").update(token).digest("hex")}`,
      JSON.stringify({ userId: user.id, createdAt: new Date().toISOString() }),
      "EX",
      600,
    );
  });

  test.afterAll(async () => {
    await db?.$disconnect();
    redis?.disconnect();
  });

  async function signIn(context: BrowserContext, baseURL: string | undefined) {
    await context.addCookies([{ name: SESSION_COOKIE, value: token, url: baseURL ?? "" }]);
  }

  test("renders the header controls", async ({ page, context, baseURL }) => {
    await signIn(context, baseURL);
    await page.goto("/dashboard");

    for (const id of ["menu-button", "bell", "user-menu", "currency-switcher", "usage-chip"]) {
      await expect(page.getByTestId(id), id).toBeVisible();
    }
    await expect(page.getByTestId("bottom-nav")).toBeHidden();
  });

  test("renders the bottom nav and the more sheet on a phone", async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(context, baseURL);
    await page.goto("/dashboard");

    for (const id of ["dashboard", "orders", "clients", "vehicles", "more"]) {
      await expect(page.getByTestId(`tab-${id}`), id).toBeVisible();
    }

    const sheet = page.getByTestId("more-sheet");
    await expect(sheet).toBeHidden();
    await page.getByTestId("tab-more").click();
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId("menu-documents")).toBeVisible();
    await expect(sheet.getByTestId("menu-cargoBoard")).toHaveCount(0);
    await expect(sheet.getByTestId("menu-driver")).toHaveCount(0);

    await sheet.getByTestId("menu-clients").click();
    await expect(page).toHaveURL(/\/clients$/);
    await expect(sheet).toBeHidden();
  });

  test("opens the help sheet with tips for the current page", async ({ page, context, baseURL }) => {
    await signIn(context, baseURL);
    await page.goto("/clients");
    const help = page.getByTestId("help-sheet");
    await expect(help).toBeHidden();
    await page.getByTestId("help-button").click();
    await expect(help).toHaveAttribute("data-topic", "clients");
    await expect(help.getByRole("listitem")).toHaveCount(2);
  });

  test("keeps the floating add button above the bottom nav", async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(context, baseURL);
    expect((await page.request.post("/api/tour", { data: { action: "dismiss" } })).ok()).toBe(true);
    await page.goto("/orders?type=INTERNATIONAL");

    const fab = page.getByTestId("orders-add");
    await expect(fab).toHaveCount(1);
    const button = await fab.boundingBox();
    const nav = await page.getByTestId("bottom-nav").boundingBox();
    if (button === null || nav === null) throw new Error("missing layout box");
    expect(button.y + button.height).toBeLessThanOrEqual(nav.y);

    await fab.click();
    await expect(page).toHaveURL(/\/orders\/new$/);
  });
});