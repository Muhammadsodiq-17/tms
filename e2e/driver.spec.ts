import { createHash, randomBytes, randomInt } from "node:crypto";
import { connect } from "node:net";
import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { Redis } from "ioredis";
import { SESSION_COOKIE } from "../src/lib/auth-paths";

const E2E_DATABASE_URL = "postgresql://e2e:e2e@localhost:5432/yolnoma_e2e";
const E2E_REDIS_URL = "redis://localhost:6379";
const CONNECT_TIMEOUT_MS = 1000;

/** Host and port of a connection URL; null when the value is missing or not a valid URL. */
function hostAndPort(value: string | undefined, defaultPort: number): { host: string; port: number } | null {
  if (value === undefined || value.trim() === "") return null;
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const port = url.port === "" ? defaultPort : Number(url.port);
    if (host === "" || !Number.isInteger(port) || port < 1 || port > 65535) return null;
    return { host, port };
  } catch {
    return null;
  }
}

/** Plain TCP connect, so no client library prints connection errors. */
function canConnect(target: { host: string; port: number } | null): Promise<boolean> {
  if (target === null) return Promise.resolve(false);
  return new Promise((resolve) => {
    const socket = connect({ host: target.host, port: target.port });
    let settled = false;
    const finish = (reachable: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(reachable);
    };
    const timer = setTimeout(() => finish(false), CONNECT_TIMEOUT_MS);
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

async function servicesReachable(): Promise<boolean> {
  const [postgres, redis] = await Promise.all([
    canConnect(hostAndPort(process.env.DATABASE_URL, 5432)),
    canConnect(hostAndPort(process.env.REDIS_URL, 6379)),
  ]);
  return postgres && redis;
}

// Created only after the guard has passed, so a machine without the services never opens a connection.
let db: PrismaClient | undefined;
let redis: Redis | undefined;

test.beforeAll(async () => {
  if (!(await servicesReachable())) {
    test.skip(true, "needs postgres and redis: run npm run db:up");
  }
});

test.afterAll(async () => {
  await db?.$disconnect();
  redis?.disconnect();
});

async function seedDriver(prisma: PrismaClient, store: Redis) {
  const suffix = randomBytes(4).toString("hex");
  const phone = `+99890${randomInt(1_000_000, 9_999_999)}`;
  const { id: companyId } = await prisma.company.create({ data: { name: `E2E ${suffix}` } });
  const user = await prisma.user.create({
    data: { companyId, role: "DRIVER", status: "ACTIVE", fullName: "E2E Driver", phone },
  });
  const driver = await prisma.driver.create({ data: { companyId, userId: user.id, fullName: "E2E Driver", phone } });
  await prisma.rolePermission.create({
    data: { companyId, role: "DRIVER", area: "ORDERS", action: "VIEW", allowed: true },
  });
  const client = await prisma.client.create({ data: { companyId, name: "E2E Client" } });
  const category = await prisma.cargoCategory.create({ data: { companyId, code: "E2E", name: "E2E" } });
  const kind = await prisma.vehicleKind.create({ data: { companyId, code: "E2E", name: "E2E" } });
  const vehicle = await prisma.vehicle.create({
    data: { companyId, kindId: kind.id, plate: `E2E${suffix}`, capacityKg: 1000 },
  });
  await prisma.order.create({
    data: {
      companyId,
      number: `E2E-${suffix}`,
      type: "LOCAL",
      status: "ASSIGNED",
      clientId: client.id,
      driverId: driver.id,
      vehicleId: vehicle.id,
      cargoCategoryId: category.id,
      cargoDescription: "Test",
      weightKg: 100,
      priceMinor: 0n,
      currency: "UZS",
      originCity: "Toshkent",
      destinationCity: "Samarqand",
      plannedPickupAt: new Date(),
      plannedDeliveryAt: new Date(Date.now() + 86_400_000),
    },
  });
  const token = randomBytes(32).toString("base64url");
  await store.set(
    `session:${createHash("sha256").update(token).digest("hex")}`,
    JSON.stringify({ userId: user.id, createdAt: new Date().toISOString() }),
    "EX",
    600,
  );
  return { token, companyId };
}

test("driver shares location, finishes the trip and sharing ends", async ({ page, context, baseURL }) => {
  db = new PrismaClient({ datasourceUrl: E2E_DATABASE_URL });
  redis = new Redis(E2E_REDIS_URL);
  const prisma = db;

  const { token, companyId } = await seedDriver(prisma, redis);
  await context.addCookies([{ name: SESSION_COOKIE, value: token, url: baseURL ?? "" }]);
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 41.31, longitude: 69.28 });
  await page.goto("/driver");

  const status = page.getByTestId("order-status");
  await expect(status).toHaveAttribute("data-status", "ASSIGNED");
  await expect(page.getByTestId("share-toggle")).not.toBeChecked();
  await page.getByTestId("share-toggle").check();
  await expect.poll(() => prisma.gpsPoint.count({ where: { companyId } })).toBeGreaterThan(0);

  for (const expected of ["LOADING", "IN_TRANSIT", "DELIVERED"]) {
    await page.getByTestId("next-status").click();
    await expect(status).toHaveAttribute("data-status", expected);
  }
  await expect(page.getByTestId("share-toggle")).toHaveCount(0);
});