import { describe, expect, it } from "vitest";
import { hashToken } from "@/server/auth/session";
import { handleGetKey, handleGpsStatus, handleKeyAction } from "./integration";
import { createTestWorld, sessionRequest } from "./testing";

type World = ReturnType<typeof createTestWorld>;

const act = (world: World, userId: string, action: string) =>
  handleKeyAction(sessionRequest(userId, "/api/gps/keys", { action }), world.deps);

describe("GPS API keys", () => {
  it("shows the raw key once and stores only its hash", async () => {
    const world = createTestWorld();
    const created = await act(world, "owner-a", "create");
    expect(created.status).toBe(201);
    const { apiKey } = (await created.json()) as { apiKey: string };
    expect(world.keys[0].apiKeyHash).toBe(hashToken(apiKey));
    expect(JSON.stringify(world.keys)).not.toContain(apiKey);

    const read = await handleGetKey(sessionRequest("owner-a", "/api/gps/keys"), world.deps);
    expect(await read.text()).not.toContain(apiKey);
    expect(world.audits).toEqual(["GPS_KEY_CREATED"]);
  });

  it("rotates and revokes", async () => {
    const world = createTestWorld();
    await act(world, "owner-a", "create");
    expect((await act(world, "owner-a", "create")).status).toBe(409);
    expect((await act(world, "owner-a", "rotate")).status).toBe(201);
    expect(world.keys.map((key) => key.active)).toEqual([false, true]);
    expect((await act(world, "owner-a", "revoke")).status).toBe(200);
    expect(world.keys.every((key) => !key.active)).toBe(true);
    expect((await act(world, "owner-a", "rotate")).status).toBe(409 - 0);
  });

  it("allows only the OWNER", async () => {
    const world = createTestWorld();
    expect((await act(world, "manager-a", "create")).status).toBe(403);
    expect((await act(world, "driver-a", "create")).status).toBe(403);
    expect((await act(world, "nobody", "create")).status).toBe(401);
    expect(world.keys).toHaveLength(0);
  });

  it("keeps company A away from company B", async () => {
    const world = createTestWorld();
    await act(world, "owner-b", "create");
    const read = await handleGetKey(sessionRequest("owner-a", "/api/gps/keys"), world.deps);
    expect(await read.json()).toEqual({ key: null });
    expect((await act(world, "owner-a", "revoke")).status).toBe(404);
    expect(world.keys[0].active).toBe(true);
  });

  it("counts status only for the session company", async () => {
    const world = createTestWorld();
    await world.deps.repo.insertPoints("company-b", [
      {
        integrationId: null,
        vehicleId: "veh-b",
        driverId: null,
        deviceId: "DEV-B",
        lat: 41,
        lng: 69,
        speed: null,
        heading: null,
        recordedAt: new Date("2026-12-04T05:00:00.000Z"),
        source: "TRACKER",
      },
    ]);
    const response = await handleGpsStatus(
      sessionRequest("owner-a", "/api/gps/status?companyId=company-b"),
      world.deps,
    );
    expect(await response.json()).toEqual({ vehiclesWithDevice: 1, vehiclesReporting: 0, lastPointAt: null });
  });
});