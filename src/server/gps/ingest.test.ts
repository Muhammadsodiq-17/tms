import { describe, expect, it } from "vitest";
import { handleIngest, MAX_BATCH } from "./ingest-handler";
import { generateApiKey } from "./integration";
import { createTestWorld, ingestRequest } from "./testing";

const point = (over: Record<string, unknown> = {}) => ({
  deviceId: "DEV-A",
  lat: 41.31,
  lng: 69.28,
  time: "2026-12-04T05:59:00.000Z",
  ...over,
});

async function setup(options: { limit?: number } = {}) {
  const world = createTestWorld(options);
  const { raw, record } = generateApiKey();
  await world.deps.repo.createKey("company-a", record);
  const send = (points: unknown[], key: string = raw, extra: Record<string, unknown> = {}) =>
    handleIngest(ingestRequest(key, { points, ...extra }), world.deps);
  return { world, send, record };
}

describe("GPS ingest", () => {
  it("saves a valid point and publishes it to the key's company", async () => {
    const { world, send } = await setup();
    const response = await send([point()]);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ saved: 1, rejected: [] });
    expect(world.published[0].companyId).toBe("company-a");
  });

  it("rejects a wrong key and a revoked key", async () => {
    const { world, send } = await setup();
    expect((await send([point()], generateApiKey().raw)).status).toBe(401);
    expect((await send([point()], "short")).status).toBe(401);
    await world.deps.repo.revokeKeys("company-a", world.deps.now());
    expect((await send([point()])).status).toBe(401);
    expect(world.points).toHaveLength(0);
  });

  it("rejects an unknown device", async () => {
    const { send } = await setup();
    const response = await send([point({ deviceId: "NOPE" })]);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ rejected: [{ index: 0, code: "UNKNOWN_DEVICE" }] });
  });

  it("cannot write to another company, even when the body names it", async () => {
    const { world, send, record } = await setup();
    const response = await send([point({ deviceId: "DEV-B", companyId: "company-b" })], undefined, {
      companyId: "company-b",
    });
    expect(response.status).toBe(422);
    expect(world.points).toHaveLength(0);
    expect(record.apiKeyHash).toHaveLength(64);
  });

  it("caps the batch size", async () => {
    const { world, send } = await setup();
    const response = await send(Array.from({ length: MAX_BATCH + 1 }, () => point()));
    expect(response.status).toBe(413);
    expect(world.points).toHaveLength(0);
  });

  it("validates ranges and timestamps point by point", async () => {
    const { send } = await setup();
    const response = await send([
      point({ lat: 91 }),
      point({ lng: -181 }),
      point({ heading: 360 }),
      point({ speed: -1 }),
      point({ time: "2026-12-04T07:00:00.000Z" }),
      point({ time: "2026-11-01T00:00:00.000Z" }),
      point(),
    ]);
    const body = (await response.json()) as { saved: number; rejected: Array<{ code: string }> };
    expect(body.saved).toBe(1);
    expect(body.rejected.map((item) => item.code)).toEqual([
      "INVALID_POINT",
      "INVALID_POINT",
      "INVALID_POINT",
      "INVALID_POINT",
      "TIME_IN_FUTURE",
      "TIME_TOO_OLD",
    ]);
  });

  it("is idempotent by device and time", async () => {
    const { world, send } = await setup();
    await send([point(), point()]);
    const again = await send([point()]);
    expect(await again.json()).toMatchObject({ saved: 0, duplicates: 1 });
    expect(world.points).toHaveLength(1);
  });

  it("throttles points closer than the interval", async () => {
    const { send } = await setup();
    const response = await send([
      point({ time: "2026-12-04T05:59:00.000Z" }),
      point({ time: "2026-12-04T05:59:03.000Z" }),
      point({ time: "2026-12-04T05:59:10.000Z" }),
    ]);
    expect(await response.json()).toMatchObject({ saved: 2, throttled: 1 });
  });

  it("requires the GPS add-on", async () => {
    const { world, send } = await setup();
    world.addOns.delete("company-a");
    expect((await send([point()])).status).toBe(403);
    expect(world.points).toHaveLength(0);
  });

  it("limits requests per key", async () => {
    const { send } = await setup({ limit: 1 });
    expect((await send([point()])).status).toBe(200);
    expect((await send([point()])).status).toBe(429);
  });
});