import { describe, expect, it, vi } from "vitest";
import { createMemoryStorage } from "@/server/documents/storage";
import { APP_URL, createTestWorld, NOW, sessionRequest } from "@/server/gps/testing";
import type { OrderRecord } from "@/server/orders/ports";
import { handleCurrentOrder, handleDriverPoint, handleDriverStatus } from "./handlers";
import { handlePodUpload, type PodDeps, type PodDocument } from "./pod";

function setup() {
  const world = createTestWorld();
  const order = (id: string, companyId: string, driverId: string) =>
    ({
      id,
      companyId,
      driverId,
      vehicleId: companyId === "company-a" ? "veh-a" : "veh-b",
      number: id.toUpperCase(),
      status: "IN_TRANSIT",
      plannedPickupAt: NOW,
      actualDeliveryAt: null,
    }) as unknown as OrderRecord;
  const orders = [order("order-a", "company-a", "drv-a"), order("order-b", "company-b", "drv-b")];
  const documents: Array<PodDocument & { companyId: string; id: string }> = [];
  const storage = createMemoryStorage();

  const deps: PodDeps = {
    ...world.deps,
    drivers: { findByUserId: async (companyId) => (companyId === "company-a" ? { id: "drv-a" } : null) },
    orders: {
      find: async (companyId, id) => orders.find((item) => item.companyId === companyId && item.id === id) ?? null,
      list: async (companyId, query) => {
        const items = orders.filter(
          (item) => item.companyId === companyId && item.driverId === query.driverId && item.status === query.status,
        );
        return { items, total: items.length };
      },
    },
    storage,
    podDocuments: {
      findByUpload: async (companyId, orderId, suffix) =>
        documents.find(
          (item) => item.companyId === companyId && item.orderId === orderId && item.fileKey.endsWith(suffix),
        ) ?? null,
      create: async (companyId, input) => {
        const row = { ...input, companyId, id: `doc-${documents.length + 1}` };
        documents.push(row);
        return row;
      },
    },
  };
  return { world, deps, orders, documents, storage };
}

const point = (orderId: string) => ({ orderId, lat: 41, lng: 69, time: NOW.toISOString() });

async function upload(orderId: string, uploadId: string, bytes = [0xff, 0xd8, 0xff, 0x00]) {
  const form = new FormData();
  form.set("orderId", orderId);
  form.set("uploadId", uploadId);
  form.set("file", new Blob([new Uint8Array(bytes)]), "photo.jpg");
  const encoded = new Response(form);
  const body = await encoded.arrayBuffer();
  return new Request(`${APP_URL}/api/driver/pod`, {
    method: "POST",
    headers: {
      cookie: sessionRequest("driver-a", "/").headers.get("cookie") ?? "",
      origin: APP_URL,
      "content-type": encoded.headers.get("content-type") ?? "",
      "content-length": String(body.byteLength),
    },
    body,
  });
}

describe("driver handlers", () => {
  it("returns only the driver's own company order", async () => {
    const { deps } = setup();
    const text = await (await handleCurrentOrder(sessionRequest("driver-a", "/x"), deps)).text();
    expect(text).toContain("order-a");
    expect(text).not.toContain("order-b");
    expect((await handleCurrentOrder(sessionRequest("owner-a", "/x"), deps)).status).toBe(403);
  });

  it("stores a phone point for the active order and stops when it ends", async () => {
    const { world, deps, orders } = setup();
    const send = (orderId: string) =>
      handleDriverPoint(sessionRequest("driver-a", "/api/tracking/point", point(orderId)), deps, world.deps);
    expect((await send("order-b")).status).toBe(404);
    expect((await send("order-a")).status).toBe(200);
    expect(world.points).toMatchObject([{ companyId: "company-a", source: "DRIVER_PHONE", vehicleId: "veh-a" }]);
    orders[0].status = "DELIVERED";
    expect((await send("order-a")).status).toBe(409);
  });

  it("does not pass another company's order to the status change", async () => {
    const { deps } = setup();
    const change = vi.fn(async () => new Response("ok"));
    const run = (orderId: string) =>
      handleDriverStatus(sessionRequest("driver-a", `/x?orderId=${orderId}`, { status: "DELIVERED" }), deps, change);
    expect((await run("order-b")).status).toBe(404);
    expect(change).not.toHaveBeenCalled();
    expect((await run("order-a")).status).toBe(200);
  });

  it("saves a proof once and rejects foreign orders and wrong files", async () => {
    const { deps, documents, storage } = setup();
    const id = "11111111-1111-4111-8111-111111111111";
    expect((await handlePodUpload(await upload("order-b", id), deps)).status).toBe(404);
    expect((await handlePodUpload(await upload("order-a", id, [1, 2, 3]), deps)).status).toBe(400);
    expect((await handlePodUpload(await upload("order-a", id), deps)).status).toBe(201);
    expect((await handlePodUpload(await upload("order-a", id), deps)).status).toBe(200);
    expect(documents).toHaveLength(1);
    expect(storage.keys()[0].startsWith("company-a/")).toBe(true);
  });
});