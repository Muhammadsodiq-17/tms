import { randomBytes } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type { OrderStatus, PrismaClient } from "@prisma/client";
import { SESSION_COOKIE } from "../src/lib/auth-paths";
import { isValidPlate, normalizePlate } from "../src/lib/plate";
import { apiJson, describeResult, expectSuccess } from "./helpers/api";
import { plantKnownOtp } from "./helpers/otp";
import {
  connectServices,
  disconnectServices,
  ensureCatalog,
  randomPhone,
  seedCompany,
  type E2eServices,
} from "./helpers/seed";
import { servicesReachable } from "./helpers/services";

/*
 * One company from sign-in to payment, then a second company that must see nothing of it.
 *
 * Sign-in goes through the real login form and the real verify-otp route (see helpers/otp.ts). The company
 * is created by the form; reference data (vehicle kinds, a cargo category and its compatibility rules) is
 * written with Prisma; vehicle, driver, client, order, assignment, statuses, invoice and payment go through
 * the public API, exactly as the screens call it. Ids are looked up in the database by unique markers
 * because this spec does not depend on the shape of the API's JSON answers.
 */

const PLATE_CANDIDATES = ["01 A 123 BC", "01 B 456 CD", "01 123 ABC", "01 456 BCD", "10 A 777 AA", "01A123BC"];
const PRICE_MINOR = "50000000"; // 500 000 UZS

function pickPlates(): [string, string] {
  const unique = [...new Set(PLATE_CANDIDATES.map((plate) => normalizePlate(plate)).filter((plate) => isValidPlate(plate)))];
  const [first, second] = unique;
  if (first === undefined || second === undefined) {
    throw new Error("fewer than two sample plates are valid for src/lib/plate.ts: put valid plates into PLATE_CANDIDATES");
  }
  return [first, second];
}

const instant = (offsetMs: number): string => new Date(Date.now() + offsetMs).toISOString().replace(/\.\d{3}Z$/, "Z");
const today = (): string => new Date().toISOString().slice(0, 10);

/** Waits for the next login step; when the form shows an error instead, fails with its text. */
async function nextStepOrFormError(page: Page, expected: Locator, what: string): Promise<void> {
  const formError = page.getByTestId("form-error");
  await expect(expected.or(formError).first()).toBeVisible({ timeout: 60_000 });
  if (await formError.isVisible()) throw new Error(`${what}: the login form said "${await formError.innerText()}"`);
}

async function statusOf(prisma: PrismaClient, orderId: string): Promise<OrderStatus> {
  return (await prisma.order.findUniqueOrThrow({ where: { id: orderId }, select: { status: true } })).status;
}

async function moveOrder(page: Page, prisma: PrismaClient, orderId: string, status: OrderStatus): Promise<void> {
  expectSuccess(await apiJson(page, "PATCH", `/api/orders/${orderId}/status`, { status }), `move to ${status}`);
  expect(await statusOf(prisma, orderId)).toBe(status);
}

test.describe("smoke: one company from sign-in to payment", () => {
  let services: E2eServices | undefined;

  test.beforeAll(async () => {
    if (!(await servicesReachable())) {
      test.skip(true, "needs postgres and redis: run npm run db:up");
    }
    services = connectServices();
    await ensureCatalog(services.prisma);
  });

  test.afterAll(async () => {
    await disconnectServices(services);
  });

  function connected(): E2eServices {
    if (services === undefined) throw new Error("services are not connected");
    return services;
  }

  test("sign in, set up the fleet, deliver and get paid for an order, and stay invisible to another company", async ({
    page,
    context,
    baseURL,
  }) => {
    test.setTimeout(300_000);
    const { prisma, store } = connected();
    const suffix = randomBytes(4).toString("hex");
    const phone = randomPhone();
    const clientName = `Smoke client ${suffix}`;
    const driverName = `Smoke driver ${suffix}`;
    const cargoMarker = `Smoke cargo ${suffix}`;
    const [reeferPlate, dryPlate] = pickPlates();

    let companyId = "";
    let clientId = "";
    let driverId = "";
    let reeferVehicleId = "";
    let dryVehicleId = "";
    let orderId = "";
    let orderNumber = "";
    let invoiceId = "";
    let invoiceNumber = "";

    await test.step("sign in with a one-time code and create the company", async () => {
      await page.goto("/login");
      await expect(page.getByTestId("login-form")).toHaveAttribute("data-ready", "true");
      await page.getByTestId("phone-input").fill(phone);
      await page.getByTestId("send-code").click();
      await nextStepOrFormError(page, page.getByTestId("code-input"), "requesting the code");

      const code = await plantKnownOtp(store, phone);
      await page.getByTestId("code-input").fill(code);
      await page.getByTestId("verify-code").click();
      await nextStepOrFormError(page, page.getByTestId("company-input"), "verifying the code");

      await page.getByTestId("company-input").fill(`Smoke ${suffix}`);
      await page.getByTestId("name-input").fill("Smoke Owner");
      await page.getByTestId("create-company").click();
      await expect(page).toHaveURL(/\/dashboard/, { timeout: 60_000 });

      const owner = await prisma.user.findUniqueOrThrow({ where: { phone } });
      expect(owner.role).toBe("OWNER");
      expect(owner.status).toBe("ACTIVE");
      expect(owner.companyId).not.toBeNull();
      companyId = owner.companyId ?? "";
    });

    await test.step("the new company's dashboard is empty", async () => {
      await page.goto("/dashboard");
      await expect(page.getByTestId("kpi-activeTrips-value")).toHaveText("0");
      await expect(page.getByTestId("finance-empty")).toBeVisible();
    });

    await test.step("reference data: two vehicle kinds and a cargo category only one of them may carry", async () => {
      const reefer = await prisma.vehicleKind.create({ data: { companyId, code: "E2E_REEFER", name: "E2E reefer" } });
      const dry = await prisma.vehicleKind.create({ data: { companyId, code: "E2E_DRY", name: "E2E dry van" } });
      const category = await prisma.cargoCategory.create({ data: { companyId, code: "E2E_FROZEN", name: "E2E frozen food" } });
      await prisma.cargoVehicleRule.createMany({
        data: [
          { companyId, cargoCategoryId: category.id, vehicleKindId: reefer.id, allowed: true },
          { companyId, cargoCategoryId: category.id, vehicleKindId: dry.id, allowed: false },
        ],
      });

      const created = await apiJson(page, "POST", "/api/vehicles", { kindId: reefer.id, plate: reeferPlate, capacityKg: 20_000 });
      expectSuccess(created, "create the reefer vehicle");
      expectSuccess(
        await apiJson(page, "POST", "/api/vehicles", { kindId: dry.id, plate: dryPlate, capacityKg: 20_000 }),
        "create the dry van",
      );
      expectSuccess(await apiJson(page, "POST", "/api/drivers", { fullName: driverName, phone: randomPhone("91") }), "create the driver");
      expectSuccess(await apiJson(page, "POST", "/api/clients", { name: clientName }), "create the client");

      reeferVehicleId = (await prisma.vehicle.findFirstOrThrow({ where: { companyId, plate: reeferPlate } })).id;
      dryVehicleId = (await prisma.vehicle.findFirstOrThrow({ where: { companyId, plate: dryPlate } })).id;
      driverId = (await prisma.driver.findFirstOrThrow({ where: { companyId, fullName: driverName } })).id;
      clientId = (await prisma.client.findFirstOrThrow({ where: { companyId, name: clientName } })).id;

      const order = await apiJson(page, "POST", "/api/orders", {
        type: "LOCAL",
        clientId,
        cargoCategoryId: category.id,
        cargoDescription: cargoMarker,
        weightKg: 1000,
        priceMinor: PRICE_MINOR,
        currency: "UZS",
        originCity: "Toshkent",
        destinationCity: "Samarqand",
        plannedPickupAt: instant(3_600_000),
        plannedDeliveryAt: instant(2 * 86_400_000),
      });
      expectSuccess(order, "create the order");
      const row = await prisma.order.findFirstOrThrow({ where: { companyId, cargoDescription: cargoMarker } });
      orderId = row.id;
      orderNumber = row.number;
      expect(row.status).toBe("NEW");
    });

    await test.step("an incompatible vehicle is rejected, a compatible one is accepted", async () => {
      const rejected = await apiJson(page, "POST", `/api/orders/${orderId}/assign`, { vehicleId: dryVehicleId, driverId });
      expect(rejected.status, `assigning the dry van: ${describeResult(rejected)}`).toBeGreaterThanOrEqual(400);
      expect(rejected.status).toBeLessThan(500);
      const untouched = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
      expect(untouched.status).toBe("NEW");
      expect(untouched.vehicleId).toBeNull();

      expectSuccess(await apiJson(page, "POST", `/api/orders/${orderId}/assign`, { vehicleId: reeferVehicleId, driverId }), "assign the reefer");
      const assigned = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
      expect(assigned.status).toBe("ASSIGNED");
      expect(assigned.vehicleId).toBe(reeferVehicleId);
      expect(assigned.driverId).toBe(driverId);
    });

    await test.step("the order moves through loading, transit and delivery", async () => {
      await moveOrder(page, prisma, orderId, "LOADING");
      await moveOrder(page, prisma, orderId, "IN_TRANSIT");

      await page.goto("/dashboard");
      await expect(page.getByTestId("kpi-activeTrips-value")).toHaveText("1");

      await moveOrder(page, prisma, orderId, "DELIVERED");
    });

    await test.step("the delivered order is invoiced", async () => {
      const created = await apiJson(page, "POST", "/api/invoices", {
        clientId,
        currency: "UZS",
        issueDate: today(),
        items: [{ kind: "order", orderId }],
      });
      expectSuccess(created, "create the invoice");
      const invoice = await prisma.invoice.findFirstOrThrow({ where: { companyId, clientId } });
      invoiceId = invoice.id;
      invoiceNumber = invoice.number;
      expect(invoice.totalMinor).toBe(BigInt(PRICE_MINOR));

      expectSuccess(await apiJson(page, "POST", `/api/invoices/${invoiceId}/send`), "send the invoice");
      expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } })).status).toBe("SENT");

      // Whether the server moves the order to INVOICED by itself is not visible from the schemas: accept both.
      const before = await statusOf(prisma, orderId);
      if (before !== "INVOICED") await moveOrder(page, prisma, orderId, "INVOICED");
      test.info().annotations.push({
        type: "note",
        description: before === "INVOICED" ? "INVOICED was set by the server" : "INVOICED was set through the status API",
      });
    });

    await test.step("a payment settles the invoice", async () => {
      expectSuccess(
        await apiJson(page, "POST", `/api/invoices/${invoiceId}/payments`, { amountMinor: PRICE_MINOR, currency: "UZS", method: "CASH" }),
        "record the payment",
      );
      expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } })).status).toBe("PAID");
      const payment = await prisma.payment.findFirstOrThrow({ where: { companyId, invoiceId } });
      expect(payment.appliedMinor).toBe(BigInt(PRICE_MINOR));

      const before = await statusOf(prisma, orderId);
      if (before !== "PAID") await moveOrder(page, prisma, orderId, "PAID");
      test.info().annotations.push({
        type: "note",
        description: before === "PAID" ? "PAID was set by the server" : "PAID was set through the status API",
      });
    });

    await test.step("the dashboard shows the money", async () => {
      await page.goto("/dashboard");
      await expect(page.getByTestId("finance-empty")).toHaveCount(0);
      await expect(page.getByTestId("finance-UZS")).toBeVisible();
      await expect(page.getByTestId("payments-UZS")).toBeVisible();
      const received = (await page.getByTestId("payments-UZS-received").innerText()).replace(/\D/g, "");
      expect(received).toContain("500000");

      const report = await apiJson(page, "GET", "/api/reports/dashboard");
      expectSuccess(report, "dashboard report");
      const finance = (report.body as { finance: { hasData: boolean; blocks: Array<{ currency: string }> } }).finance;
      expect(finance.hasData).toBe(true);
      expect(finance.blocks.map((block) => block.currency)).toContain("UZS");
    });

    await test.step("a second company sees none of it", async () => {
      const other = await seedCompany(connected(), `${suffix}-other`);
      await context.clearCookies();
      await context.addCookies([{ name: SESSION_COOKIE, value: other.ownerToken, url: baseURL ?? "" }]);

      await page.goto("/dashboard");
      await expect(page.getByTestId("kpi-activeTrips-value")).toHaveText("0");
      await expect(page.getByTestId("finance-empty")).toBeVisible();

      const markers = [clientName, driverName, cargoMarker, reeferPlate, dryPlate, orderNumber, invoiceNumber];

      for (const path of [
        "/api/orders",
        "/api/vehicles",
        "/api/drivers",
        "/api/clients",
        "/api/invoices",
        "/api/payments",
        "/api/reports/dashboard",
      ]) {
        const result = await apiJson(page, "GET", path);
        expect(result.status, `${path}: ${describeResult(result)}`).toBe(200);
        const text = JSON.stringify(result.body);
        for (const marker of markers) expect(text, `${path} leaked "${marker}"`).not.toContain(marker);
      }

      for (const path of [
        `/api/orders/${orderId}`,
        `/api/invoices/${invoiceId}`,
        `/api/vehicles/${reeferVehicleId}`,
        `/api/drivers/${driverId}`,
        `/api/clients/${clientId}`,
      ]) {
        const result = await apiJson(page, "GET", path);
        expect([403, 404], `${path}: HTTP ${result.status}`).toContain(result.status);
        const text = JSON.stringify(result.body);
        for (const marker of markers) expect(text, `${path} leaked "${marker}"`).not.toContain(marker);
      }

      for (const path of [`/orders/${orderId}`, `/invoices/${invoiceId}`, `/vehicles/${reeferVehicleId}`, `/clients/${clientId}`]) {
        await page.goto(path);
        const html = await page.content();
        for (const marker of markers) expect(html, `${path} leaked "${marker}"`).not.toContain(marker);
      }

      const cancel = await apiJson(page, "PATCH", `/api/orders/${orderId}/status`, { status: "CANCELLED", reason: "not mine" });
      expect([403, 404], `cancelling another company's order: HTTP ${cancel.status}`).toContain(cancel.status);
      expect(await statusOf(prisma, orderId)).toBe("PAID");

      const pay = await apiJson(page, "POST", `/api/invoices/${invoiceId}/payments`, { amountMinor: "1000", currency: "UZS", method: "CASH" });
      expect([403, 404], `paying another company's invoice: HTTP ${pay.status}`).toContain(pay.status);
      expect(await prisma.payment.count({ where: { invoiceId } })).toBe(1);
    });
  });
});