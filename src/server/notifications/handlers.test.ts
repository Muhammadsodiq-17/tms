import { describe, expect, it } from "vitest";
import { handleGetPreferences, handleListNotifications, handleMarkRead, handleSetPreference } from "./handlers";
import { APP_URL, createNotifyWorld, NOW, sessionRequest, type NotifyWorld } from "./testing";

const seed = (world: NotifyWorld, companyId: string, userId: string, title: string) =>
  world.deps.repo.create(companyId, { userId, type: "T", title, body: "b", data: {}, now: NOW });

describe("notification routes", () => {
  it("lists only the caller's own notifications", async () => {
    const world = createNotifyWorld();
    await seed(world, "company-a", "owner-a", "A-OWNER");
    await seed(world, "company-a", "manager-a", "A-MANAGER");
    await seed(world, "company-b", "owner-b", "B-OWNER");
    const response = await handleListNotifications(
      sessionRequest("owner-a", "/api/notifications?userId=manager-a&companyId=company-b"),
      world.deps,
    );
    const text = await response.text();
    expect(text).toContain("A-OWNER");
    expect(text).not.toContain("A-MANAGER");
    expect(text).not.toContain("B-OWNER");
    expect(JSON.parse(text)).toMatchObject({ unread: 1 });
  });

  it("company B cannot mark company A's notification as read", async () => {
    const world = createNotifyWorld();
    await seed(world, "company-a", "owner-a", "A1");
    const id = world.notifications[0].id;
    const foreign = await handleMarkRead(
      sessionRequest("owner-b", "/api/notifications", { body: { ids: [id] } }),
      world.deps,
    );
    expect(await foreign.json()).toEqual({ updated: 0 });
    expect(world.notifications[0].readAt).toBeNull();

    const own = await handleMarkRead(
      sessionRequest("owner-a", "/api/notifications", { body: { ids: [id] } }),
      world.deps,
    );
    expect(await own.json()).toEqual({ updated: 1 });
    const all = await handleMarkRead(
      sessionRequest("owner-a", "/api/notifications", { body: { all: true } }),
      world.deps,
    );
    expect(await all.json()).toEqual({ updated: 0 });
  });

  it("marks everything read for the caller only", async () => {
    const world = createNotifyWorld();
    await seed(world, "company-a", "owner-a", "A1");
    await seed(world, "company-a", "manager-a", "A2");
    await handleMarkRead(sessionRequest("owner-a", "/api/notifications", { body: { all: true } }), world.deps);
    expect(world.notifications.map((item) => item.readAt !== null)).toEqual([true, false]);
  });

  it("needs a session, a same-origin request and a valid query", async () => {
    const world = createNotifyWorld();
    expect((await handleListNotifications(sessionRequest("nobody", "/api/notifications"), world.deps)).status).toBe(401);
    expect(
      (await handleListNotifications(sessionRequest("owner-a", "/api/notifications?limit=500"), world.deps)).status,
    ).toBe(400);
    const foreignOrigin = new Request(`${APP_URL}/api/notifications`, {
      method: "POST",
      headers: { cookie: "x", origin: "http://evil.test", "content-type": "application/json" },
      body: JSON.stringify({ all: true }),
    });
    expect((await handleMarkRead(foreignOrigin, world.deps)).status).toBeGreaterThanOrEqual(400);
  });
});

describe("preference routes", () => {
  it("shows defaults and what the user can receive", async () => {
    const world = createNotifyWorld();
    const read = async (userId: string) =>
      (
        (await (await handleGetPreferences(sessionRequest(userId, "/api/notifications/preferences"), world.deps)).json()) as {
          channels: Array<{ channel: string; enabled: boolean; available: boolean }>;
        }
      ).channels;
    const owner = await read("owner-a");
    expect(owner.find((row) => row.channel === "IN_APP")).toEqual({ channel: "IN_APP", enabled: true, available: true });
    expect(owner.find((row) => row.channel === "SMS")).toEqual({ channel: "SMS", enabled: false, available: true });
    expect(owner.find((row) => row.channel === "PUSH")?.available).toBe(false);
    const accountant = await read("accountant-a");
    expect(accountant.find((row) => row.channel === "SMS")?.available).toBe(false);
    expect(accountant.find((row) => row.channel === "EMAIL")?.available).toBe(false);
  });

  it("stores the change under the session's company and user, whatever the body says", async () => {
    const world = createNotifyWorld();
    const response = await handleSetPreference(
      sessionRequest("owner-b", "/api/notifications/preferences", {
        body: { channel: "SMS", enabled: true, companyId: "company-a", userId: "owner-a" },
      }),
      world.deps,
    );
    expect(response.status).toBe(200);
    expect(world.prefs).toEqual([{ companyId: "company-b", userId: "owner-b", channel: "SMS", enabled: true }]);
    const bad = await handleSetPreference(
      sessionRequest("owner-a", "/api/notifications/preferences", { body: { channel: "FAX", enabled: true } }),
      world.deps,
    );
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect(world.prefs).toHaveLength(1);
  });
});