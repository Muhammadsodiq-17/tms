import { createHash, randomBytes, randomInt } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { PrismaClient, type SubscriptionStatus } from "@prisma/client";
import { Redis } from "ioredis";
import { SESSION_COOKIE } from "../src/lib/auth-paths";
import { ADD_ONS, PLANS } from "../src/lib/catalog";
import { servicesReachable } from "./helpers/services";

const E2E_DATABASE_URL = "postgresql://e2e:e2e@localhost:5432/yolnoma_e2e";
const E2E_REDIS_URL = "redis://localhost:6379";
const DAY_MS = 86_400_000;

function planOf(code: string) {
  const plan = PLANS.find((entry) => entry.code === code);
  if (plan === undefined) throw new Error(`plan ${code} is not in the catalogue`);
  return plan;
}

async function getJson(page: Page, path: string) {
  return page.evaluate(async (target) => {
    const response = await fetch(target);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: response.status, body: (await response.json()) as Record<string, any> };
  }, path);
}

async function postJson(page: Page, path: string, payload: unknown) {
  return page.evaluate(
    async ({ target, data }) => {
      const response = await fetch(target, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(data),
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return { status: response.status, body: (await response.json()) as Record<string, any> };
    },
    { target: path, data: payload },
  );
}

async function signIn(context: BrowserContext, baseURL: string | undefined, token: string) {
  await context.clearCookies();
  await context.addCookies([{ name: SESSION_COOKIE, value: token, url: baseURL ?? "" }]);
}

test.describe("without a session", () => {
  test("the billing APIs refuse anonymous callers", async ({ request }) => {
    for (const path of ["/api/billing/subscription", "/api/billing/addons"]) {
      expect((await request.get(path)).status(), path).toBe(401);
    }
  });

  test("the billing page needs a session", async ({ page }) => {
    await page.goto("/settings/billing");
    expect(new URL(page.url()).pathname).not.toBe("/settings/billing");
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
    for (const addOn of ADD_ONS) await db.addOn.upsert({ where: { code: addOn.code }, update: {}, create: addOn });
  });

  test.afterAll(async () => {
    await db?.$disconnect();
    redis?.disconnect();
  });

  function services(): { prisma: PrismaClient; store: Redis } {
    if (db === undefined || redis === undefined) throw new Error("services are not connected");
    return { prisma: db, store: redis };
  }

  async function seedCompany(suffix: string, status: SubscriptionStatus, planCode = "TRIAL") {
    const { prisma, store } = services();
    const phone = `+99890${randomInt(1_000_000, 9_999_999)}`;
    const { id: companyId } = await prisma.company.create({ data: { name: `E2E billing ${suffix}` } });
    const user = await prisma.user.create({
      data: { companyId, role: "OWNER", status: "ACTIVE", fullName: "E2E Owner", phone },
    });
    const plan = await prisma.plan.findUniqueOrThrow({ where: { code: planCode } });
    const now = Date.now();
    const subscription = await prisma.subscription.create({
      data: {
        companyId,
        planId: plan.id,
        status,
        trialEndsAt: status === "TRIAL" ? new Date(now + 14 * DAY_MS) : null,
        currentPeriodStart: new Date(now - DAY_MS),
        currentPeriodEnd: new Date(now + (status === "TRIAL" ? 14 : status === "ACTIVE" ? 30 : -1) * DAY_MS),
        expiredAt: status === "EXPIRED" ? new Date(now - DAY_MS) : null,
      },
    });
    const token = randomBytes(32).toString("base64url");
    await store.set(
      `session:${createHash("sha256").update(token).digest("hex")}`,
      JSON.stringify({ userId: user.id, createdAt: new Date().toISOString() }),
      "EX",
      600,
    );
    return { companyId, userId: user.id, subscriptionId: subscription.id, token };
  }

  test("a trial company sees the days left, its usage and every plan with prices from the catalogue", async ({
    page,
    context,
    baseURL,
  }) => {
    const owner = await seedCompany(randomBytes(4).toString("hex"), "TRIAL");
    await signIn(context, baseURL, owner.token);
    await page.goto("/settings/billing");

    const banner = page.getByTestId("billing-banner");
    await expect(banner).toHaveAttribute("data-kind", "trial");
    await expect(banner).toContainText("14");
    await expect(page.getByTestId("usage-vehicles")).toContainText(`0/${planOf("TRIAL").maxVehicles}`);

    for (const plan of PLANS) await expect(page.getByTestId(`plan-${plan.code}`)).toBeVisible();
    await expect(page.getByTestId("plan-TRIAL")).toHaveAttribute("data-current", "true");
    await expect(page.getByTestId("plan-STARTER")).toHaveAttribute("data-current", "false");

    const price = (await page.getByTestId("plan-price-STARTER").textContent()) ?? "";
    expect(price.replace(/\D/g, "")).toContain((planOf("STARTER").monthlyPriceMinor / 100n).toString());
  });

  test("an expired company sees the expired banner and can still use billing", async ({ page, context, baseURL }) => {
    const owner = await seedCompany(randomBytes(4).toString("hex"), "EXPIRED");
    await signIn(context, baseURL, owner.token);
    await page.goto("/settings/billing");

    await expect(page.getByTestId("billing-banner")).toHaveAttribute("data-kind", "expired");
    await expect(page.getByTestId("plan-action-STARTER")).toBeVisible();
    await expect(page.getByTestId("enterprise-contact")).toBeVisible();

    const subscription = await getJson(page, "/api/billing/subscription");
    expect(subscription.status).toBe(200);
    expect(subscription.body.subscription).toMatchObject({ status: "EXPIRED", readOnly: true });
  });

  test("a company never sees another company's plan or add-ons", async ({ page, context, baseURL }) => {
    const { prisma } = services();
    const suffix = randomBytes(4).toString("hex");
    const mine = await seedCompany(suffix, "TRIAL");
    const other = await seedCompany(`${suffix}-other`, "ACTIVE", "BUSINESS");
    const gps = await prisma.addOn.findUniqueOrThrow({ where: { code: "GPS" } });
    await prisma.subscriptionAddOn.create({
      data: {
        companyId: other.companyId,
        subscriptionId: other.subscriptionId,
        addOnId: gps.id,
        activatedAt: new Date(),
        expiresAt: null,
      },
    });

    await signIn(context, baseURL, mine.token);
    await page.goto("/settings/billing");
    await expect(page.getByTestId("addon-state-GPS")).toHaveAttribute("data-state", "AVAILABLE");

    const spoofed = await getJson(page, `/api/billing/subscription?companyId=${other.companyId}`);
    expect(spoofed.body.subscription).toMatchObject({ planCode: "TRIAL", status: "TRIAL" });
    const spoofedAddOns = await getJson(page, `/api/billing/addons?companyId=${other.companyId}`);
    expect(spoofedAddOns.body.addOns.find((entry: { code: string }) => entry.code === "GPS")).toMatchObject({ state: "AVAILABLE" });

    await signIn(context, baseURL, other.token);
    await page.reload();
    await expect(page.getByTestId("addon-state-GPS")).toHaveAttribute("data-state", "ACTIVE");
    await expect(page.getByTestId("plan-BUSINESS")).toHaveAttribute("data-current", "true");
  });

  test("the enterprise contact request creates a lead for this company only", async ({ page, context, baseURL }) => {
    const { prisma } = services();
    const suffix = randomBytes(4).toString("hex");
    const mine = await seedCompany(suffix, "TRIAL");
    const other = await seedCompany(`${suffix}-other`, "TRIAL");

    await signIn(context, baseURL, mine.token);
    await page.goto("/settings/billing");
    await page.getByTestId("enterprise-contact").click();
    await page.getByTestId("request-name").fill("Aziz Karimov");
    await page.getByTestId("request-phone").fill("+998 90 123 45 67");
    await page.getByTestId("request-note").fill("Need a quote");
    await page.getByTestId("request-submit").click();

    await expect(page.getByTestId("billing-notice")).toHaveAttribute("data-kind", "ok");
    await expect(page.getByTestId("request-form")).toHaveCount(0);

    const leads = await prisma.addOnLead.findMany({ where: { companyId: mine.companyId } });
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({
      kind: "ENTERPRISE",
      addOnCode: null,
      requestedById: mine.userId,
      contactPhone: "+998901234567",
      note: "Need a quote",
      status: "NEW",
    });
    expect(await prisma.addOnLead.count({ where: { companyId: other.companyId } })).toBe(0);
  });

  test("an add-on request marks the add-on as requested and a second request is refused", async ({
    page,
    context,
    baseURL,
  }) => {
    const { prisma } = services();
    const mine = await seedCompany(randomBytes(4).toString("hex"), "TRIAL");
    await signIn(context, baseURL, mine.token);
    await page.goto("/settings/billing");

    await page.getByTestId("addon-request-GPS").click();
    await page.getByTestId("request-name").fill("Aziz Karimov");
    await page.getByTestId("request-phone").fill("+998 90 123 45 67");
    await page.getByTestId("request-submit").click();

    await expect(page.getByTestId("addon-state-GPS")).toHaveAttribute("data-state", "REQUESTED");
    await expect(page.getByTestId("addon-request-GPS")).toHaveCount(0);

    const lead = await prisma.addOnLead.findFirstOrThrow({ where: { companyId: mine.companyId } });
    expect(lead).toMatchObject({ kind: "ADDON", addOnCode: "GPS", requestedById: mine.userId, status: "NEW" });

    const again = await postJson(page, "/api/billing/request", {
      kind: "ADDON",
      code: "GPS",
      contactName: "Aziz Karimov",
      contactPhone: "+998 90 123 45 67",
    });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("ALREADY_REQUESTED");
  });

  test("buying a plan and switching add-ons works only where the server allows the stub", async ({
    page,
    context,
    baseURL,
  }) => {
    const mine = await seedCompany(randomBytes(4).toString("hex"), "TRIAL");
    await signIn(context, baseURL, mine.token);
    await page.goto("/settings/billing");

    const addOns = await getJson(page, "/api/billing/addons");
    const stubOn = addOns.body.stubActivation === true;

    if (stubOn) {
      await page.getByTestId("addon-activate-ANALYTICS").click();
      await expect(page.getByTestId("addon-state-ANALYTICS")).toHaveAttribute("data-state", "ACTIVE");
      await page.getByTestId("addon-deactivate-ANALYTICS").click();
      await expect(page.getByTestId("addon-state-ANALYTICS")).toHaveAttribute("data-state", "AVAILABLE");

      await page.getByTestId("plan-action-STARTER").click();
      await expect(page.getByTestId("plan-STARTER")).toHaveAttribute("data-current", "true");
      await expect(page.getByTestId("billing-banner")).toHaveCount(0);
      const subscription = await getJson(page, "/api/billing/subscription");
      expect(subscription.body.subscription).toMatchObject({ planCode: "STARTER", status: "ACTIVE", readOnly: false });
    } else {
      await expect(page.getByTestId("addon-activate-ANALYTICS")).toHaveCount(0);
      const refused = await postJson(page, "/api/billing/addons", { code: "ANALYTICS", action: "activate" });
      expect(refused.status).toBe(403);
      expect(refused.body.error.code).toBe("STUB_NOT_ALLOWED");

      await page.getByTestId("plan-action-STARTER").click();
      await expect(page.getByTestId("billing-notice")).toHaveAttribute("data-kind", "error");
      const subscription = await getJson(page, "/api/billing/subscription");
      expect(subscription.body.subscription).toMatchObject({ planCode: "TRIAL", status: "TRIAL" });
    }
  });

  test("an expired company can read but not write, while a trial company can write", async ({ page, context, baseURL }) => {
    const suffix = randomBytes(4).toString("hex");
    const expired = await seedCompany(suffix, "EXPIRED");
    const trial = await seedCompany(`${suffix}-trial`, "TRIAL");

    await signIn(context, baseURL, expired.token);
    await page.goto("/settings/billing");
    const read = await getJson(page, "/api/clients");
    expect(read.status).toBe(200);
    const blocked = await postJson(page, "/api/clients", { name: `E2E client ${suffix}` });
    expect(blocked.status).toBe(402);
    expect(blocked.body.error).toMatchObject({ code: "SUBSCRIPTION_EXPIRED", upgrade: true, readOnly: true });

    await signIn(context, baseURL, trial.token);
    await page.reload();
    const allowed = await postJson(page, "/api/clients", { name: `E2E client ${suffix}` });
    expect(allowed.status).not.toBe(402);
    expect(allowed.status).not.toBe(404);
  });
});
