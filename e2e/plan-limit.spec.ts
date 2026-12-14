import { randomBytes } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { SESSION_COOKIE } from "../src/lib/auth-paths";
import { PLANS } from "../src/lib/catalog";
import { apiJson, describeResult, errorCode, expectSuccess } from "./helpers/api";
import { pickPlates } from "./helpers/plates";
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
 * Plan limits. billing.spec.ts already covers a company whose stored status is EXPIRED, so this file covers:
 *  - the vehicle limit of the plan (TRIAL allows PLANS[TRIAL].maxVehicles active vehicles);
 *  - a trial whose end date has passed while the stored status is still TRIAL: the app must treat it as
 *    expired (reads open, writes refused) without anyone flipping the status.
 */

interface Usage {
  status: string;
  vehicles: { used: number; max: number };
  canAddVehicle: boolean;
}

function trialVehicleLimit(): number {
  const plan = PLANS.find((entry) => entry.code === "TRIAL");
  if (plan === undefined) throw new Error("the TRIAL plan is not in the catalogue");
  return plan.maxVehicles;
}

async function signInAs(context: BrowserContext, baseURL: string | undefined, token: string): Promise<void> {
  await context.clearCookies();
  await context.addCookies([{ name: SESSION_COOKIE, value: token, url: baseURL ?? "" }]);
}

async function usageOf(page: Page): Promise<Usage> {
  const result = await apiJson(page, "GET", "/api/plans/usage");
  expectSuccess(result, "plan usage");
  return result.body as Usage;
}

test.describe("plan limits", () => {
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

  test("a company at its vehicle limit cannot add another; a freed slot works again; limits are per company", async ({
    page,
    context,
    baseURL,
  }) => {
    const s = connected();
    const { prisma } = s;
    const suffix = randomBytes(4).toString("hex");
    const limit = trialVehicleLimit();
    const [firstPlate = "", secondPlate = ""] = pickPlates(2);

    const full = await seedCompany(s, `limit-${suffix}`);
    const kind = await prisma.vehicleKind.create({ data: { companyId: full.companyId, code: "E2E", name: "E2E" } });
    const seededPlates = Array.from({ length: limit }, (_, index) => `E2E${suffix}${index}`);
    await prisma.vehicle.createMany({
      data: seededPlates.map((plate) => ({ companyId: full.companyId, kindId: kind.id, plate, capacityKg: 1000 })),
    });

    await signInAs(context, baseURL, full.ownerToken);
    await page.goto("/vehicles");

    const atLimit = await usageOf(page);
    expect(atLimit.status).toBe("TRIAL");
    expect(atLimit.vehicles).toEqual({ used: limit, max: limit });
    expect(atLimit.canAddVehicle).toBe(false);

    const body = { kindId: kind.id, plate: firstPlate, capacityKg: 1000 };
    const rejected = await apiJson(page, "POST", "/api/vehicles", body);
    expect(rejected.status, describeResult(rejected)).toBe(403);
    expect(rejected.body).toMatchObject({
      error: { code: "PLAN_LIMIT_REACHED", resource: "vehicles", used: limit, max: limit, upgrade: true },
    });
    expect(await prisma.vehicle.count({ where: { companyId: full.companyId } })).toBe(limit);

    // Only active vehicles count: deactivating one frees a slot.
    await prisma.vehicle.updateMany({
      where: { companyId: full.companyId, plate: seededPlates[0] },
      data: { isActive: false },
    });
    const freed = await usageOf(page);
    expect(freed.vehicles.used).toBe(limit - 1);
    expect(freed.canAddVehicle).toBe(true);

    expectSuccess(await apiJson(page, "POST", "/api/vehicles", body), "add a vehicle into the freed slot");
    const refilled = await usageOf(page);
    expect(refilled.vehicles.used).toBe(limit);
    expect(refilled.canAddVehicle).toBe(false);

    const again = await apiJson(page, "POST", "/api/vehicles", { ...body, plate: secondPlate });
    expect(again.status, describeResult(again)).toBe(403);
    expect(errorCode(again)).toBe("PLAN_LIMIT_REACHED");

    // Another company's full fleet does not count against this one.
    const other = await seedCompany(s, `limit-other-${suffix}`);
    const otherKind = await prisma.vehicleKind.create({ data: { companyId: other.companyId, code: "E2E", name: "E2E" } });
    await signInAs(context, baseURL, other.ownerToken);
    await page.goto("/vehicles");
    expectSuccess(
      await apiJson(page, "POST", "/api/vehicles", { kindId: otherKind.id, plate: firstPlate, capacityKg: 1000 }),
      "the other company adds its first vehicle",
    );
  });

  test("a trial past its end date can read but not write, before anyone flips the stored status", async ({
    page,
    context,
    baseURL,
  }) => {
    const s = connected();
    const { prisma } = s;
    const suffix = randomBytes(4).toString("hex");
    const [plate = ""] = pickPlates(1);

    const company = await seedCompany(s, `expired-${suffix}`);
    const kind = await prisma.vehicleKind.create({ data: { companyId: company.companyId, code: "E2E", name: "E2E" } });
    await prisma.subscription.update({
      where: { companyId: company.companyId },
      data: { trialEndsAt: new Date(Date.now() - 3_600_000) },
    });
    const stored = await prisma.subscription.findUniqueOrThrow({ where: { companyId: company.companyId } });
    expect(stored.status, "the stored status must still say TRIAL").toBe("TRIAL");

    await signInAs(context, baseURL, company.ownerToken);
    await page.goto("/vehicles");

    for (const path of ["/api/vehicles", "/api/clients", "/api/drivers"]) {
      const read = await apiJson(page, "GET", path);
      expect(read.status, `read ${path}: ${describeResult(read)}`).toBe(200);
    }
    const usage = await usageOf(page);
    expect(usage.status).toBe("EXPIRED");
    expect(usage.canAddVehicle).toBe(false);

    const writes = [
      { path: "/api/vehicles", body: { kindId: kind.id, plate, capacityKg: 1000 } },
      { path: "/api/clients", body: { name: `Expired client ${suffix}` } },
      { path: "/api/drivers", body: { fullName: `Expired driver ${suffix}`, phone: randomPhone("93") } },
    ];
    for (const write of writes) {
      const result = await apiJson(page, "POST", write.path, write.body);
      expect([402, 403], `write ${write.path}: ${describeResult(result)}`).toContain(result.status);
      expect(errorCode(result), write.path).toBe("SUBSCRIPTION_EXPIRED");
    }

    const id = { companyId: company.companyId };
    expect(await prisma.vehicle.count({ where: id })).toBe(0);
    expect(await prisma.client.count({ where: id })).toBe(0);
    expect(await prisma.driver.count({ where: id })).toBe(0);
  });
});