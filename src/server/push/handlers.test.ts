import { describe, expect, it } from "vitest";
import { createNotifyWorld, sessionRequest } from "@/server/notifications/testing";
import { handlePushConfig, handleSubscribe, handleUnsubscribe } from "./handlers";

const subscription = (endpoint = "https://push.example.test/a") => ({
  endpoint,
  keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" },
});

describe("push routes", () => {
  it("stores one subscription per endpoint for the caller", async () => {
    const world = createNotifyWorld();
    const send = () =>
      handleSubscribe(sessionRequest("owner-a", "/api/push/subscribe", { body: subscription() }), world.deps);
    expect((await send()).status).toBe(201);
    expect((await send()).status).toBe(201);
    expect(world.pushSubs).toMatchObject([{ companyId: "company-a", userId: "owner-a" }]);
  });

  it("rejects insecure endpoints and bad keys", async () => {
    const world = createNotifyWorld();
    const insecure = await handleSubscribe(
      sessionRequest("owner-a", "/x", { body: subscription("http://push.example.test/a") }),
      world.deps,
    );
    expect(insecure.status).toBeGreaterThanOrEqual(400);
    const badKeys = await handleSubscribe(
      sessionRequest("owner-a", "/x", {
        body: { endpoint: "https://push.example.test/a", keys: { p256dh: "a b", auth: "" } },
      }),
      world.deps,
    );
    expect(badKeys.status).toBeGreaterThanOrEqual(400);
    expect(world.pushSubs).toHaveLength(0);
  });

  it("caps subscriptions per user", async () => {
    const world = createNotifyWorld();
    for (let index = 0; index < 10; index += 1) {
      await handleSubscribe(
        sessionRequest("owner-a", "/x", { body: subscription(`https://push.example.test/${index}`) }),
        world.deps,
      );
    }
    const last = await handleSubscribe(
      sessionRequest("owner-a", "/x", { body: subscription("https://push.example.test/over") }),
      world.deps,
    );
    expect(last.status).toBe(409);
    expect(world.pushSubs).toHaveLength(10);
  });

  it("company B cannot remove company A's subscription", async () => {
    const world = createNotifyWorld();
    await handleSubscribe(sessionRequest("owner-a", "/x", { body: subscription() }), world.deps);
    const foreign = await handleUnsubscribe(
      sessionRequest("owner-b", "/x", { body: { endpoint: "https://push.example.test/a" } }),
      world.deps,
    );
    expect(await foreign.json()).toEqual({ removed: 0 });
    expect(world.pushSubs).toHaveLength(1);
    const own = await handleUnsubscribe(
      sessionRequest("owner-a", "/x", { body: { endpoint: "https://push.example.test/a" } }),
      world.deps,
    );
    expect(await own.json()).toEqual({ removed: 1 });
  });

  it("exposes the public key only when it looks valid, and needs a session", async () => {
    const world = createNotifyWorld();
    const key = "B".repeat(87);
    const ok = await handlePushConfig(sessionRequest("owner-a", "/x"), world.deps, key);
    expect(await ok.json()).toEqual({ publicKey: key, subscribed: false });
    const none = await handlePushConfig(sessionRequest("owner-a", "/x"), world.deps, "short");
    expect(await none.json()).toEqual({ publicKey: null, subscribed: false });
    expect((await handlePushConfig(sessionRequest("nobody", "/x"), world.deps, key)).status).toBe(401);
  });
});