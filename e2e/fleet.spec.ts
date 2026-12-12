import { createHash, randomBytes, randomInt } from "node:crypto";
import { expect, test, type BrowserContext } from "@playwright/test";
import { PrismaClient, type SubscriptionStatus } from "@prisma/client";
import { Redis } from "ioredis";
import { SESSION_COOKIE } from "../src/lib/auth-paths";
import { PLANS, type PlanCode } from "../src/lib/catalog";
import { appMessages } from "../src/lib/i18n/app-messages";
import { formatPlate } from "../src/lib/plate";
import { servicesReachable } from "./helpers/services";

/*
 * Add-on state asserted by "inventory and routing offer an upgrade to billing ...":
 *  - OFF: a TRIAL company with no add-on rows. The catalogue gives TRIAL includesInventory = false and
 *    includesRouting = false, so hasFeature(companyId, "inventory" | "routing") is false and both pages
 *    render the upgrade notice.
 *  - ON: an ACTIVE ENTERPRISE company. The catalogue includes inventory and routing in that plan, so the
 *    notice disappears. This covers the plan-included path only, not an activated SubscriptionAddOn row.
 * The demo company from prisma/seed.ts is not used: every test seeds its own company, so the result does
 * not depend on what the seed or an earlier run left behind.
 */

const E2E_DATABASE_URL = "postgresql://e2e:e2e@localhost:5432/yolnoma_e2e";
const E2E_REDIS_URL = "redis://localhost:6379";
const DAY_MS = 86_400_000;
const BILLING_LINK = 'a[href="/settings/billing"]';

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
  test("the fleet pages need a session", async ({ page }) => {
    for (const path of ["/vehicles", "/inventory", "/routing"]) {
      await page.goto(path);
      expect(new URL(page.url()).pathname, path).not.toBe(path);
    }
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
    // Insert-only, exactly like prisma/seed.ts: never overwrites prices edited later.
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

  /** A company with an owner, a session and a subscription on the given plan. */
  async function seedCompany(suffix: string, planCode: PlanCode, status: SubscriptionStatus) {
    const { prisma, store } = services();
    const phone = `+99890${randomInt(1_000_000, 9_999_999)}`;
    const { id: companyId } = await prisma.company.create({ data: { name: `E2E fleet ${suffix}` } });
    const user = await prisma.user.create({
      data: { companyId, role: "OWNER", status: "ACTIVE", fullName: "E2E Owner", phone },
    });
    const plan = await prisma.plan.findUniqueOrThrow({ where: { code: planCode } });
    const now = Date.now();
    const periodDays = status === "TRIAL" ? 14 : 30;
    await prisma.subscription.create({
      data: {
        companyId,
        planId: plan.id,
        status,
        trialEndsAt: status === "TRIAL" ? new Date(now + periodDays * DAY_MS) : null,
        currentPeriodStart: new Date(now - DAY_MS),
        currentPeriodEnd: new Date(now + periodDays * DAY_MS),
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

  async function seedVehicle(companyId: string, suffix: string) {
    const { prisma } = services();
    const kind = await prisma.vehicleKind.create({ data: { companyId, code: "E2E", name: "E2E" } });
    const plate = `E2E${suffix.toUpperCase()}`;
    const vehicle = await prisma.vehicle.create({
      data: { companyId, kindId: kind.id, plate, capacityKg: 1000 },
    });
    return { id: vehicle.id, plate };
  }

  test("the vehicles list links a plate to the vehicle detail page", async ({ page, context, baseURL }) => {
    const suffix = randomBytes(4).toString("hex");
    const owner = await seedCompany(suffix, "TRIAL", "TRIAL");
    const vehicle = await seedVehicle(owner.companyId, suffix);
    await signIn(context, baseURL, owner.token);

    await page.goto("/vehicles");
    const plate = page.getByTestId("vehicle-plate").getByRole("link");
    await expect(plate).toHaveText(formatPlate(vehicle.plate));
    await plate.click();

    await expect(page).toHaveURL(new RegExp(`/vehicles/${vehicle.id}$`));
    await expect(page.getByTestId("vehicle-title")).toHaveText(formatPlate(vehicle.plate));
    await expect(page.getByTestId("fuel-section")).toBeVisible();
  });

  test("a fuel entry can be added on the vehicle detail page", async ({ page, context, baseURL }) => {
    const suffix = randomBytes(4).toString("hex");
    const owner = await seedCompany(suffix, "TRIAL", "TRIAL");
    const vehicle = await seedVehicle(owner.companyId, suffix);
    await signIn(context, baseURL, owner.token);

    await page.goto(`/vehicles/${vehicle.id}`);
    await expect(page.getByTestId("fuel-row")).toHaveCount(0);

    await page.getByRole("button", { name: text("fuel.add") }).click();
    const liters = page.getByLabel(text("fuel.field.liters"));
    await liters.fill("45");
    await page.getByLabel(text("fuel.field.total")).fill("500000");
    // The date, currency (UZS) and full tank are pre-filled by the page; the threshold form has its own save button.
    const form = page.locator("form").filter({ has: liters });
    await form.getByRole("button", { name: text("common.save") }).click();

    const row = page.getByTestId("fuel-row");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(/45[.,]00/);
  });

  test("inventory and routing offer an upgrade to billing while the add-on is off, and not once the plan includes it", async ({
    page,
    context,
    baseURL,
  }) => {
    const suffix = randomBytes(4).toString("hex");
    const off = await seedCompany(suffix, "TRIAL", "TRIAL");
    const on = await seedCompany(`${suffix}-on`, "ENTERPRISE", "ACTIVE");

    const gated = [
      { path: "/inventory", notice: "addon.inventory", ready: "inventory.empty.title" },
      { path: "/routing", notice: "addon.routing", ready: "routing.title" },
    ] as const;

    for (const entry of gated) {
      await signIn(context, baseURL, off.token);
      await page.goto(entry.path);
      await expect(page.getByText(text(entry.notice))).toBeVisible();
      const linksWhenOff = await page.locator(BILLING_LINK).count();

      await signIn(context, baseURL, on.token);
      await page.goto(entry.path);
      await expect(page.getByText(text(entry.ready)).first()).toBeVisible();
      await expect(page.getByText(text(entry.notice))).toHaveCount(0);
      const linksWhenOn = await page.locator(BILLING_LINK).count();

      // The notice adds a link to /settings/billing on top of whatever the app shell already links to.
      expect(linksWhenOff, entry.path).toBeGreaterThan(linksWhenOn);
    }
  });
});