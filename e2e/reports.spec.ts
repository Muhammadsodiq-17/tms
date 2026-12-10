import { createHash, randomBytes, randomInt } from "node:crypto";
import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { Redis } from "ioredis";
import { SESSION_COOKIE } from "../src/lib/auth-paths";
import { servicesReachable } from "./helpers/services";

const E2E_DATABASE_URL = "postgresql://e2e:e2e@localhost:5432/yolnoma_e2e";
const E2E_REDIS_URL = "redis://localhost:6379";

test.describe("without a session", () => {
  test("the report APIs refuse anonymous callers", async ({ request }) => {
    for (const path of [
      "/api/reports/dashboard",
      "/api/reports/trip-profit",
      "/api/reports/analytics",
      "/api/reports/export",
    ]) {
      expect((await request.get(path)).status(), path).toBe(401);
    }
  });

  test("the dashboard page needs a session", async ({ page }) => {
    await page.goto("/dashboard");
    expect(new URL(page.url()).pathname).not.toBe("/dashboard");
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

  function services(): { prisma: PrismaClient; store: Redis } {
    if (db === undefined || redis === undefined) throw new Error("services are not connected");
    return { prisma: db, store: redis };
  }

  async function seedOwner(suffix: string) {
    const { prisma, store } = services();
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
    return { companyId, token };
  }

  /** One vehicle, driver and client, one trip in transit, one USD invoice for it and one fuel expense. */
  async function seedActivity(companyId: string, suffix: string, revenueMinor: bigint) {
    const { prisma } = services();
    const client = await prisma.client.create({ data: { companyId, name: `Client ${suffix}` } });
    const category = await prisma.cargoCategory.create({ data: { companyId, code: "E2E", name: "E2E" } });
    const kind = await prisma.vehicleKind.create({ data: { companyId, code: "E2E", name: "E2E" } });
    const vehicle = await prisma.vehicle.create({
      data: { companyId, kindId: kind.id, plate: `R${suffix}`, capacityKg: 1000 },
    });
    const driver = await prisma.driver.create({
      data: { companyId, fullName: "E2E Driver", phone: `+99891${randomInt(1_000_000, 9_999_999)}` },
    });
    const order = await prisma.order.create({
      data: {
        companyId,
        number: `E2E-${suffix}`,
        type: "LOCAL",
        status: "IN_TRANSIT",
        clientId: client.id,
        vehicleId: vehicle.id,
        driverId: driver.id,
        cargoCategoryId: category.id,
        cargoDescription: "Test",
        weightKg: 100,
        priceMinor: 0n,
        currency: "USD",
        originCity: "Toshkent",
        destinationCity: "Samarqand",
        plannedPickupAt: new Date(),
        plannedDeliveryAt: new Date(Date.now() + 2 * 86_400_000),
      },
    });
    const invoice = await prisma.invoice.create({
      data: {
        companyId,
        number: `INV-${suffix}`,
        clientId: client.id,
        status: "SENT",
        currency: "USD",
        issueDate: new Date(),
        subtotalMinor: revenueMinor,
        totalMinor: revenueMinor,
      },
    });
    await prisma.invoiceItem.create({
      data: {
        companyId,
        invoiceId: invoice.id,
        orderId: order.id,
        description: "Freight",
        unitPriceMinor: revenueMinor,
        totalMinor: revenueMinor,
      },
    });
    await prisma.expense.create({
      data: { companyId, category: "FUEL", amountMinor: 10_000n, currency: "USD", incurredAt: new Date(), orderId: order.id },
    });
  }

  test("an empty company sees the checklist, zeros and empty states", async ({ page, context, baseURL }) => {
    const owner = await seedOwner(randomBytes(4).toString("hex"));
    await context.addCookies([{ name: SESSION_COOKIE, value: owner.token, url: baseURL ?? "" }]);
    await page.goto("/dashboard");

    await expect(page.getByTestId("checklist")).toBeVisible();
    await expect(page.getByTestId("checklist-vehicle")).toHaveAttribute("data-done", "false");
    await expect(page.getByTestId("kpi-activeTrips-value")).toHaveText("0");
    await expect(page.getByTestId("kpi-vehicles-value")).toHaveText("0/0");
    await expect(page.getByTestId("status-chart-empty")).toBeVisible();
    await expect(page.getByTestId("weeks-empty")).toBeVisible();
    await expect(page.getByTestId("finance-empty")).toBeVisible();
    await expect(page.getByTestId("payments-empty")).toBeVisible();

    const body = await page.evaluate(async () => (await fetch("/api/reports/dashboard")).json());
    expect(body.finance.hasData).toBe(false);
    expect(body.finance.blocks[0]).toMatchObject({ revenueMinor: "0", expensesMinor: "0", netMinor: "0", marginBps: null });
  });

  test("a company with data sees its own numbers and never another company's", async ({ page, context, baseURL }) => {
    const suffix = randomBytes(4).toString("hex");
    const mine = await seedOwner(suffix);
    const other = await seedOwner(`${suffix}-other`);
    await seedActivity(mine.companyId, suffix, 100_000n);
    await seedActivity(other.companyId, `${suffix}o`, 987_654_321n);

    await context.addCookies([{ name: SESSION_COOKIE, value: mine.token, url: baseURL ?? "" }]);
    await page.goto("/dashboard");

    await expect(page.getByTestId("kpi-activeTrips-value")).toHaveText("1");
    await expect(page.getByTestId("kpi-vehicles-value")).toHaveText("0/1");
    await expect(page.getByTestId("checklist")).toHaveCount(0);
    await expect(page.getByTestId("finance-USD")).toBeVisible();
    await expect(page.getByTestId("payments-USD")).toBeVisible();

    const text = await page.evaluate(async () => (await fetch("/api/reports/dashboard?companyId=" + "x")).text());
    expect(text).not.toContain("987654321");
    const body = JSON.parse(text) as { finance: { blocks: Array<Record<string, unknown>> } };
    expect(body.finance.blocks).toHaveLength(1);
    expect(body.finance.blocks[0]).toMatchObject({
      currency: "USD",
      revenueMinor: "100000",
      expensesMinor: "10000",
      netMinor: "90000",
      marginBps: 9000,
      pendingMinor: "100000",
    });
  });

  test("the monthly report downloads as Excel and PDF", async ({ context, baseURL }) => {
    const owner = await seedOwner(randomBytes(4).toString("hex"));
    await context.addCookies([{ name: SESSION_COOKIE, value: owner.token, url: baseURL ?? "" }]);

    const xlsx = await context.request.get("/api/reports/export?format=xlsx");
    expect(xlsx.status()).toBe(200);
    expect(xlsx.headers()["content-disposition"]).toContain("report-");
    expect([...(await xlsx.body()).subarray(0, 2)]).toEqual([0x50, 0x4b]);

    const pdf = await context.request.get("/api/reports/export?format=pdf");
    expect(pdf.status()).toBe(200);
    expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");
  });
});