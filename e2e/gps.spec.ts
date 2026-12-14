import { randomBytes } from "node:crypto";
import { expect, test, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";
import { SESSION_COOKIE } from "../src/lib/auth-paths";
import { apiJson, describeResult, errorCode, expectSuccess, type ApiResult } from "./helpers/api";
import { connectServices, disconnectServices, ensureCatalog, seedCompany, type E2eServices } from "./helpers/seed";
import { servicesReachable } from "./helpers/services";

/*
 * GPS trackers. gps-public.spec.ts already covers "no key at all answers 401", so this file covers:
 *  - a tracker posting a batch with a valid key, and the map showing the position;
 *  - malformed, unknown, rotated-away and revoked keys being refused;
 *  - a company without the GPS feature being refused;
 *  - a key never reaching another company's vehicles.
 *
 * The key and the device mapping are created through the real API as the company OWNER. The tracker itself
 * is an anonymous request carrying only the x-api-key header. The e2e server is `next dev`, so there is no
 * Socket.io gateway: the map is checked through its own HTTP fetch of /api/gps/positions.
 */

interface Positions {
  markers: Array<{ id: string; label: string }>;
  vehicles: Array<{ vehicleId: string; plate: string; recordedAt: string | null; speed: number | null }>;
}

async function signInAs(context: BrowserContext, baseURL: string | undefined, token: string): Promise<void> {
  await context.clearCookies();
  await context.addCookies([{ name: SESSION_COOKIE, value: token, url: baseURL ?? "" }]);
}

/** create / rotate answer 201 with the raw key (shown once). The response body is never printed. */
async function issueKey(page: Page, action: "create" | "rotate"): Promise<string> {
  const result = await apiJson(page, "POST", "/api/gps/keys", { action });
  expect(result.status, `${action} the GPS key`).toBe(201);
  const key = (result.body as { apiKey?: unknown }).apiKey;
  if (typeof key !== "string") throw new Error(`the ${action} response has no apiKey`);
  return key;
}

async function ingest(request: APIRequestContext, key: string, points: unknown[]): Promise<ApiResult> {
  const response = await request.post("/api/gps/ingest", { headers: { "x-api-key": key }, data: { points } });
  return { status: response.status(), body: (await response.json()) as unknown };
}

test.describe("gps trackers", () => {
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

  test("a tracker posts a batch with a valid key and the map shows the position", async ({
    page,
    request,
    context,
    baseURL,
  }) => {
    const s = connected();
    const { prisma } = s;
    const suffix = randomBytes(4).toString("hex");
    const plate = `GPS${suffix}`;
    const deviceId = `tracker-${suffix}`;

    const company = await seedCompany(s, `gps-${suffix}`, "ACTIVE", "ENTERPRISE");
    const kind = await prisma.vehicleKind.create({ data: { companyId: company.companyId, code: "E2E", name: "E2E" } });
    const vehicle = await prisma.vehicle.create({
      data: { companyId: company.companyId, kindId: kind.id, plate, capacityKg: 1000 },
    });

    await signInAs(context, baseURL, company.ownerToken);
    await page.goto("/map");
    await expect(page.locator('svg[role="img"]')).toBeVisible();
    await expect(page.locator('svg[role="img"] text', { hasText: plate })).toHaveCount(0);

    const apiKey = await issueKey(page, "create");
    expectSuccess(await apiJson(page, "PUT", `/api/gps/devices/${vehicle.id}`, { deviceId }), "assign the tracker");
    expect((await prisma.vehicle.findUniqueOrThrow({ where: { id: vehicle.id } })).gpsDeviceId).toBe(deviceId);

    const now = Date.now();
    const at = (secondsAgo: number): string => new Date(now - secondsAgo * 1000).toISOString();
    const batch = [
      { deviceId, lat: 41.3, lng: 69.24, speed: 30, heading: 90, time: at(60) },
      { deviceId, lat: 41.31, lng: 69.25, speed: 40, heading: 90, time: at(40) },
      { deviceId, lat: 41.32, lng: 69.26, speed: 50, heading: 90, time: at(20) },
      { deviceId: `unknown-${suffix}`, lat: 41.4, lng: 69.3, time: at(20) },
      { deviceId, lat: 120, lng: 69.3, time: at(10) },
    ];

    const posted = await ingest(request, apiKey, batch);
    expect(posted.status, describeResult(posted)).toBe(200);
    expect(posted.body).toMatchObject({
      saved: 3,
      duplicates: 0,
      throttled: 0,
      rejected: [
        { index: 3, code: "UNKNOWN_DEVICE" },
        { index: 4, code: "INVALID_POINT" },
      ],
    });

    // A retry of the same batch stores nothing new.
    const retried = await ingest(request, apiKey, batch);
    expect(retried.status, describeResult(retried)).toBe(200);
    expect(retried.body).toMatchObject({ saved: 0, duplicates: 3 });

    const stored = await prisma.gpsPoint.findMany({ where: { companyId: company.companyId, deviceId } });
    expect(stored).toHaveLength(3);
    expect(stored.every((point) => point.source === "TRACKER" && point.vehicleId === vehicle.id)).toBe(true);

    const positions = await apiJson(page, "GET", "/api/gps/positions");
    expectSuccess(positions, "positions");
    const view = positions.body as Positions;
    expect(view.markers.map((marker) => marker.label)).toContain(plate);
    expect(view.vehicles.find((row) => row.vehicleId === vehicle.id)).toMatchObject({
      plate,
      speed: 50,
      recordedAt: at(20),
    });

    await page.goto("/map");
    await expect(page.locator('svg[role="img"] text', { hasText: plate })).toBeVisible();
    await expect(page.locator("li", { hasText: plate })).toContainText("50 km/h");

    // Another company: its key cannot reach this vehicle, and it sees nothing of it.
    const other = await seedCompany(s, `gps-other-${suffix}`, "ACTIVE", "ENTERPRISE");
    await signInAs(context, baseURL, other.ownerToken);
    await page.goto("/map");
    const otherKey = await issueKey(page, "create");
    const foreign = await ingest(request, otherKey, [{ deviceId, lat: 41.5, lng: 69.5, time: at(5) }]);
    expect(foreign.status, describeResult(foreign)).toBe(422);
    expect(foreign.body).toMatchObject({ saved: 0, rejected: [{ index: 0, code: "UNKNOWN_DEVICE" }] });

    const otherPositions = await apiJson(page, "GET", "/api/gps/positions");
    expectSuccess(otherPositions, "the other company's positions");
    expect(JSON.stringify(otherPositions.body)).not.toContain(plate);
    await expect(page.locator('svg[role="img"] text', { hasText: plate })).toHaveCount(0);
    expect(await prisma.gpsPoint.count({ where: { companyId: company.companyId, deviceId } })).toBe(3);
  });

  test("ingest rejects malformed, unknown, rotated-away and revoked keys", async ({
    page,
    request,
    context,
    baseURL,
  }) => {
    const s = connected();
    const suffix = randomBytes(4).toString("hex");
    const company = await seedCompany(s, `gps-keys-${suffix}`, "ACTIVE", "ENTERPRISE");
    await signInAs(context, baseURL, company.ownerToken);
    await page.goto("/map");

    // The device is not mapped to any vehicle, so a key that is ACCEPTED answers 422, and a refused one 401.
    const probe = [{ deviceId: `none-${suffix}`, lat: 41.3, lng: 69.2, time: new Date(Date.now() - 20_000).toISOString() }];
    const expectRefused = async (key: string, label: string): Promise<void> => {
      const result = await ingest(request, key, probe);
      expect(result.status, `${label}: ${describeResult(result)}`).toBe(401);
      expect(errorCode(result), label).toBe("INVALID_API_KEY");
    };
    const expectAccepted = async (key: string, label: string): Promise<void> => {
      const result = await ingest(request, key, probe);
      expect(result.status, `${label}: ${describeResult(result)}`).toBe(422);
    };

    await expectRefused("not-a-key", "malformed key");
    await expectRefused("gps_short", "too short key");
    await expectRefused(`gps_${randomBytes(32).toString("base64url")}`, "well-formed but unknown key");

    const first = await issueKey(page, "create");
    await expectAccepted(first, "the freshly created key");

    const second = await issueKey(page, "rotate");
    await expectRefused(first, "the rotated-away key");
    await expectAccepted(second, "the rotated-in key");

    expectSuccess(await apiJson(page, "POST", "/api/gps/keys", { action: "revoke" }), "revoke the key");
    await expectRefused(second, "the revoked key");
  });

  test("a company without the GPS feature is refused", async ({ page, request, context, baseURL }) => {
    const s = connected();
    const suffix = randomBytes(4).toString("hex");
    const company = await seedCompany(s, `gps-trial-${suffix}`); // TRIAL: includesGps is false
    await signInAs(context, baseURL, company.ownerToken);
    await page.goto("/map");
    await expect(page.locator('svg[role="img"]')).toHaveCount(0);

    const key = await issueKey(page, "create");
    const probe = [{ deviceId: `none-${suffix}`, lat: 41.3, lng: 69.2, time: new Date(Date.now() - 20_000).toISOString() }];
    const posted = await ingest(request, key, probe);
    expect(posted.status, describeResult(posted)).toBe(403);
    expect(posted.body).toMatchObject({ error: { code: "ADDON_REQUIRED", upgrade: true } });

    const positions = await apiJson(page, "GET", "/api/gps/positions");
    expect(positions.status, describeResult(positions)).toBe(403);
    expect(errorCode(positions)).toBe("ADDON_REQUIRED");
  });
});