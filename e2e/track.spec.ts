import { createHash, randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type { OrderStatus } from "@prisma/client";
import { gpsMessages } from "../src/lib/i18n/gps-messages";
import { connectServices, disconnectServices, ensureCatalog, seedCompany, type E2eServices } from "./helpers/seed";
import { servicesReachable } from "./helpers/services";

/*
 * The public tracking page. gps-public.spec.ts already covers a malformed token, so this file covers valid
 * links (with and without a position), revoked, expired, deactivated-company and unknown links, and the
 * view counter. Rows are written directly to the e2e database; every test has its own company.
 */

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

/** The label in any locale, so the test does not depend on the default one. */
function anyLocale(key: "status.NEW" | "status.IN_TRANSIT" | "track.noPosition"): RegExp {
  return new RegExp(`^(${Object.values(gpsMessages).map((messages) => messages[key]).join("|")})$`);
}

async function seedOrder(services: E2eServices, status: OrderStatus, withVehicle = false) {
  const { prisma } = services;
  const suffix = randomBytes(4).toString("hex");
  const { companyId } = await seedCompany(services, `track-${suffix}`);
  const client = await prisma.client.create({ data: { companyId, name: `Client ${suffix}` } });
  const category = await prisma.cargoCategory.create({
    data: { companyId, code: `E2E-${suffix}`, name: `Cargo ${suffix}` },
  });

  let vehicleId: string | null = null;
  if (withVehicle) {
    const kind = await prisma.vehicleKind.create({ data: { companyId, code: "E2E", name: "E2E" } });
    const vehicle = await prisma.vehicle.create({
      data: { companyId, kindId: kind.id, plate: `TRK${suffix}`, capacityKg: 1000 },
    });
    vehicleId = vehicle.id;
  }

  const now = Date.now();
  const order = await prisma.order.create({
    data: {
      companyId,
      number: `E2E-${suffix}`,
      type: "LOCAL",
      status,
      clientId: client.id,
      vehicleId,
      cargoCategoryId: category.id,
      cargoDescription: "E2E cargo",
      weightKg: 100,
      priceMinor: BigInt(100_000),
      currency: "UZS",
      originCity: "Toshkent",
      destinationCity: "Samarqand",
      plannedPickupAt: new Date(now - HOUR_MS),
      plannedDeliveryAt: new Date(now + HOUR_MS),
    },
  });
  return { companyId, orderId: order.id, vehicleId, suffix };
}

/** Stores only the SHA-256 of the token, as the app does, and returns the raw token for the URL. */
async function seedLink(
  services: E2eServices,
  order: { companyId: string; orderId: string },
  overrides: { expiresAt?: Date; revokedAt?: Date } = {},
): Promise<{ id: string; token: string }> {
  const token = randomBytes(32).toString("base64url");
  const link = await services.prisma.trackingLink.create({
    data: {
      companyId: order.companyId,
      orderId: order.orderId,
      token: createHash("sha256").update(token).digest("hex"),
      expiresAt: overrides.expiresAt ?? new Date(Date.now() + HOUR_MS),
      revokedAt: overrides.revokedAt ?? null,
    },
  });
  return { id: link.id, token };
}

async function expectInvalid(page: Page, token: string): Promise<void> {
  await page.goto(`/track/${token}`);
  await expect(page.getByTestId("track-invalid")).toBeVisible();
  await expect(page.getByTestId("track-status")).toHaveCount(0);
  await expect(page.getByTestId("track-position")).toHaveCount(0);
}

test.describe("public tracking page", () => {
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

  test("a valid link on a non-active order shows the status and no position", async ({ page }) => {
    const s = connected();
    const link = await seedLink(s, await seedOrder(s, "NEW"));

    await page.goto(`/track/${link.token}`);
    await expect(page.getByTestId("track-status")).toHaveText(anyLocale("status.NEW"));
    await expect(page.getByTestId("track-no-position")).toHaveText(anyLocale("track.noPosition"));
    await expect(page.getByTestId("track-position")).toHaveCount(0);
  });

  test("an order in transit shows the driver's position with 4 decimals", async ({ page }) => {
    const s = connected();
    const order = await seedOrder(s, "IN_TRANSIT", true);
    const now = Date.now();
    await s.prisma.orderEvent.create({
      data: {
        companyId: order.companyId,
        orderId: order.orderId,
        type: "STATUS_CHANGE",
        toStatus: "LOADING",
        createdAt: new Date(now - 10 * MINUTE_MS),
      },
    });
    await s.prisma.gpsPoint.create({
      data: {
        companyId: order.companyId,
        vehicleId: order.vehicleId,
        deviceId: `phone-${order.suffix}`,
        lat: 41.311111,
        lng: 69.279722,
        recordedAt: new Date(now - MINUTE_MS),
        source: "DRIVER_PHONE",
      },
    });
    const link = await seedLink(s, order);

    await page.goto(`/track/${link.token}`);
    await expect(page.getByTestId("track-status")).toHaveText(anyLocale("status.IN_TRANSIT"));
    await expect(page.getByTestId("track-position")).toContainText("41.3111, 69.2797");
    await expect(page.getByTestId("track-no-position")).toHaveCount(0);
  });

  test("a revoked link shows nothing", async ({ page }) => {
    const s = connected();
    const link = await seedLink(s, await seedOrder(s, "NEW"), { revokedAt: new Date() });
    await expectInvalid(page, link.token);
  });

  test("an expired link shows nothing", async ({ page }) => {
    const s = connected();
    const link = await seedLink(s, await seedOrder(s, "NEW"), { expiresAt: new Date(Date.now() - MINUTE_MS) });
    await expectInvalid(page, link.token);
  });

  test("a deactivated company's link shows nothing", async ({ page }) => {
    const s = connected();
    const order = await seedOrder(s, "NEW");
    const link = await seedLink(s, order);
    await s.prisma.company.update({ where: { id: order.companyId }, data: { isActive: false } });
    await expectInvalid(page, link.token);
  });

  test("a well-formed but unknown token shows nothing", async ({ page }) => {
    await expectInvalid(page, randomBytes(32).toString("base64url"));
  });

  test("a valid visit is counted once", async ({ page }) => {
    const s = connected();
    const link = await seedLink(s, await seedOrder(s, "NEW"));

    await page.goto(`/track/${link.token}`);
    await expect(page.getByTestId("track-status")).toBeVisible();

    const row = await s.prisma.trackingLink.findUniqueOrThrow({ where: { id: link.id } });
    expect(row.viewCount).toBe(1);
    expect(row.lastViewedAt).not.toBeNull();
  });
});
