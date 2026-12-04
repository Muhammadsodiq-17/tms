import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { io as connect, type Socket } from "socket.io-client";
import { afterEach, describe, expect, it } from "vitest";
import { SESSION_COOKIE } from "@/server/auth/session";
import { APP_URL, createTestWorld } from "@/server/gps/testing";
import { publishPositions, setPublisher, type PositionEvent } from "./bus";
import { attachGateway, authorizeSocket } from "./gateway";

const event: PositionEvent = {
  vehicleId: "veh-a",
  lat: 41,
  lng: 69,
  speed: null,
  heading: null,
  recordedAt: "2026-12-04T06:00:00.000Z",
  source: "TRACKER",
};

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  setPublisher(undefined);
});

describe("realtime gateway", () => {
  it("authorizes by session, role and add-on", async () => {
    const { deps, addOns } = createTestWorld();
    const check = (userId: string) => authorizeSocket(`${SESSION_COOKIE}=${userId}`, deps, APP_URL);
    expect(await check("owner-a")).toBe("company-a");
    expect(await check("driver-a")).toBeNull();
    expect(await check("nobody")).toBeNull();
    addOns.delete("company-a");
    expect(await check("owner-a")).toBeNull();
  });

  it("delivers events only to the company's own room", async () => {
    const { deps } = createTestWorld();
    const server = createServer();
    const gateway = attachGateway(server, deps, { appUrl: APP_URL });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const url = `http://localhost:${(server.address() as AddressInfo).port}`;

    const open = async (userId: string): Promise<Socket> => {
      const socket = connect(url, { extraHeaders: { cookie: `${SESSION_COOKIE}=${userId}` }, reconnection: false });
      cleanups.push(() => socket.close());
      await new Promise<void>((resolve, reject) => {
        socket.once("connect", () => resolve());
        socket.once("connect_error", reject);
      });
      return socket;
    };

    const a = await open("owner-a");
    const b = await open("owner-b");
    cleanups.push(() => void gateway.close());

    let leaked = false;
    b.on("positions", () => {
      leaked = true;
    });
    const received = new Promise<PositionEvent[]>((resolve) => a.once("positions", resolve));
    publishPositions("company-a", [event]);

    expect(await received).toEqual([event]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(leaked).toBe(false);
  });
});