import { describe, expect, it } from "vitest";
import { createTestWorld, sessionRequest } from "./testing";
import { handleListDevices, handlePositions, handleSetDevice } from "./view-handlers";

const set = (world: ReturnType<typeof createTestWorld>, userId: string, vehicleId: string, deviceId: string) =>
  handleSetDevice(sessionRequest(userId, "/api/gps/devices", { deviceId }), world.deps, vehicleId);

describe("GPS view handlers", () => {
  it("cannot change another company's vehicle", async () => {
    const world = createTestWorld();
    expect((await set(world, "owner-a", "veh-b", "HIJACK")).status).toBe(404);
    expect(world.vehicles[1].deviceId).toBe("DEV-B");
    expect((await set(world, "owner-a", "veh-a", "NEW-1")).status).toBe(200);
    expect(world.vehicles[0].deviceId).toBe("NEW-1");
  });

  it("lists only the session company", async () => {
    const world = createTestWorld();
    for (const handler of [handleListDevices, handlePositions]) {
      const text = await (await handler(sessionRequest("owner-a", "/x?companyId=company-b"), world.deps)).text();
      expect(text).toContain("01A111AA");
      expect(text).not.toContain("01B222BB");
    }
  });

  it("gates the map by add-on and role", async () => {
    const world = createTestWorld();
    expect((await handlePositions(sessionRequest("driver-a", "/x"), world.deps)).status).toBe(403);
    world.addOns.delete("company-a");
    expect((await handlePositions(sessionRequest("owner-a", "/x"), world.deps)).status).toBe(403);
  });
});