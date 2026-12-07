import { describe, expect, it } from "vitest";
import type { AnyEvent } from "./events";
import { dispatchEvent } from "./service";
import { createNotifyWorld, NOW, pref } from "./testing";

const inTransit = (orderId: string, companyId = "company-a"): AnyEvent => ({
  type: "ORDER_IN_TRANSIT",
  companyId,
  payload: {
    orderId,
    orderNumber: `TMS-${orderId}`,
    originCity: "Toshkent",
    destinationCity: "Samarqand",
    trackUrl: null,
  },
});

const assigned = (driverUserId: string): AnyEvent => ({
  type: "ORDER_ASSIGNED",
  companyId: "company-a",
  payload: {
    orderId: "o1",
    orderNumber: "TMS-1",
    originCity: "Toshkent",
    destinationCity: "Buxoro",
    driverUserId,
    vehiclePlate: "01A111AA",
  },
});

const smsResults = (result: { deliveries: Array<{ channel: string; result: string }> }) =>
  result.deliveries.filter((item) => item.channel === "SMS").map((item) => item.result);

describe("preference routing", () => {
  it("sends in-app by default, in each recipient's language, to the right roles", async () => {
    const world = createNotifyWorld();
    await dispatchEvent(world.deps, inTransit("o1"));

    // Accountant, driver, the blocked dispatcher and company B are not recipients.
    expect(world.notifications.map((item) => item.userId).sort()).toEqual(["dispatcher-a", "manager-a", "owner-a"]);
    const title = (userId: string) => world.notifications.find((item) => item.userId === userId)?.title;
    expect(title("owner-a")).toBe("Buyurtma yoʻlda");
    expect(title("manager-a")).toBe("Заказ в пути");
    expect(title("dispatcher-a")).toBe("Order in transit");
    expect(world.sms.sent).toHaveLength(0);
    expect(world.email.sent).toHaveLength(0);
  });

  it("uses each user's enabled and available channels", async () => {
    const world = createNotifyWorld();
    world.prefs.push(pref("manager-a", "SMS", true), pref("dispatcher-a", "EMAIL", true), pref("owner-a", "IN_APP", false));
    world.chats.set("company-a|owner-a", "chat-owner");
    world.pushSubs.push({
      id: "p1",
      companyId: "company-a",
      userId: "dispatcher-a",
      endpoint: "https://push.example.test/1",
      p256dh: "k",
      auth: "a",
    });

    await dispatchEvent(world.deps, inTransit("o2"));

    expect(world.sms.sent.map((item) => item.to)).toEqual(["+998901000002"]);
    expect(world.email.sent.map((item) => item.to)).toEqual(["dispatcher-a@example.test"]);
    expect(world.telegram.sent.map((item) => item.chatId)).toEqual(["chat-owner"]);
    expect(world.push.sent.map((item) => item.target.endpoint)).toEqual(["https://push.example.test/1"]);
    expect(world.notifications.some((item) => item.userId === "owner-a")).toBe(false);
  });

  it("does not use a linked channel the user switched off", async () => {
    const world = createNotifyWorld();
    world.chats.set("company-a|owner-a", "chat-owner");
    world.prefs.push(pref("owner-a", "TELEGRAM", false));
    await dispatchEvent(world.deps, inTransit("o1"));
    expect(world.telegram.sent).toHaveLength(0);
  });

  it("follows the permission matrix", async () => {
    const world = createNotifyWorld();
    world.denied.add("DISPATCHER|ORDERS");
    await dispatchEvent(world.deps, inTransit("o1"));
    expect(world.notifications.some((item) => item.userId === "dispatcher-a")).toBe(false);
    expect(world.notifications.some((item) => item.userId === "owner-a")).toBe(true);
  });

  it("sends an assignment only to the assigned driver", async () => {
    const world = createNotifyWorld();
    await dispatchEvent(world.deps, assigned("driver-a"));
    expect(world.notifications.map((item) => item.userId)).toEqual(["driver-a"]);
  });

  it("never reaches across companies", async () => {
    const world = createNotifyWorld();
    await dispatchEvent(world.deps, assigned("owner-b"));
    expect(world.notifications).toHaveLength(0);

    await dispatchEvent(world.deps, inTransit("o1", "company-b"));
    expect(world.notifications.map((item) => [item.companyId, item.userId])).toEqual([["company-b", "owner-b"]]);
  });
});

describe("per-order rate limit", () => {
  it("limits external channels per order and keeps in-app unlimited", async () => {
    const world = createNotifyWorld({ limit: 2 });
    world.prefs.push(pref("manager-a", "SMS", true));

    const first = [];
    for (let index = 0; index < 3; index += 1) first.push(smsResults(await dispatchEvent(world.deps, inTransit("o1")))[0]);
    expect(first).toEqual(["SENT", "SENT", "RATE_LIMITED"]);
    expect(world.sms.sent).toHaveLength(2);

    // Another order has its own budget.
    expect(smsResults(await dispatchEvent(world.deps, inTransit("o2")))).toEqual(["SENT"]);

    // The budget returns with the next hour.
    world.clock.now = new Date(NOW.getTime() + 60 * 60 * 1000);
    expect(smsResults(await dispatchEvent(world.deps, inTransit("o1")))).toEqual(["SENT"]);

    expect(world.notifications.filter((item) => item.userId === "manager-a")).toHaveLength(5);
  });

  it("blocks external sends when the limiter itself fails", async () => {
    const world = createNotifyWorld();
    world.prefs.push(pref("manager-a", "SMS", true));
    const deps = {
      ...world.deps,
      limiter: {
        hit: async () => {
          throw new Error("redis down");
        },
      },
    };
    const result = await dispatchEvent(deps, inTransit("o1"));
    expect(smsResults(result)).toEqual(["RATE_LIMITED"]);
    expect(world.sms.sent).toHaveLength(0);
    expect(world.notifications.some((item) => item.userId === "manager-a")).toBe(true);
  });
});

describe("delivery bookkeeping", () => {
  it("logs SMS without the message text", async () => {
    const world = createNotifyWorld();
    world.prefs.push(pref("manager-a", "SMS", true));
    await dispatchEvent(world.deps, inTransit("o3"));
    expect(world.smsLogs).toMatchObject([
      {
        companyId: "company-a",
        userId: "manager-a",
        toPhone: "+998901000002",
        templateKey: "ORDER_IN_TRANSIT",
        status: "SENT",
        provider: "stub",
        errorMessage: null,
      },
    ]);
    expect(JSON.stringify(world.smsLogs)).not.toContain("TMS-o3");
  });

  it("records a failed SMS and still delivers the other channels", async () => {
    const world = createNotifyWorld();
    world.prefs.push(pref("manager-a", "SMS", true));
    world.sms.fail = true;
    const result = await dispatchEvent(world.deps, inTransit("o1"));
    expect(smsResults(result)).toEqual(["FAILED"]);
    expect(world.smsLogs).toMatchObject([
      { status: "FAILED", errorMessage: "SEND_FAILED", companyId: "company-a", userId: "manager-a" },
    ]);
    expect(world.notifications.some((item) => item.userId === "manager-a")).toBe(true);
  });

  it("deletes push subscriptions the provider reports as gone", async () => {
    const world = createNotifyWorld();
    world.pushSubs.push({
      id: "p1",
      companyId: "company-a",
      userId: "owner-a",
      endpoint: "https://push.example.test/old",
      p256dh: "k",
      auth: "a",
    });
    world.push.outcomes.set("https://push.example.test/old", "GONE");
    await dispatchEvent(world.deps, inTransit("o1"));
    expect(world.pushSubs).toHaveLength(0);
  });

  it("does not store a tracking link next to the in-app notification", async () => {
    const world = createNotifyWorld();
    const event = inTransit("o1");
    if (event.type === "ORDER_IN_TRANSIT") event.payload.trackUrl = "https://track.example.test/t/secret";
    await dispatchEvent(world.deps, event);
    expect(JSON.stringify(world.notifications)).not.toContain("secret");
  });
});

describe("customer SMS", () => {
  const delivered = (extra: Record<string, unknown> = {}, customer: unknown = { phone: "+998909999999", locale: "ru" }) =>
    ({
      type: "ORDER_DELIVERED",
      companyId: "company-a",
      payload: { orderId: "o9", orderNumber: "TMS-9", originCity: "Toshkent", destinationCity: "Samarqand", ...extra },
      customer,
    }) as unknown as AnyEvent;

  it("sends one price-free text in the customer's language", async () => {
    const world = createNotifyWorld();
    await dispatchEvent(world.deps, delivered({ priceMinor: 987654321, currency: "UZS" }));
    expect(world.sms.sent).toHaveLength(1);
    const [message] = world.sms.sent;
    expect(message.to).toBe("+998909999999");
    expect(message.text).toContain("Груз TMS-9");
    expect(message.text).not.toMatch(/987654321|UZS/);
    expect(world.smsLogs).toMatchObject([{ userId: null, templateKey: "ORDER_DELIVERED:customer", status: "SENT" }]);
  });

  it("logs an invalid number as failed without sending", async () => {
    const world = createNotifyWorld();
    const result = await dispatchEvent(world.deps, delivered({}, { phone: "12345", locale: "uz" }));
    expect(world.sms.sent).toHaveLength(0);
    expect(world.smsLogs).toMatchObject([{ status: "FAILED", errorMessage: "INVALID_PHONE" }]);
    expect(smsResults(result)).toEqual(["FAILED"]);
  });

  it("is limited per order", async () => {
    const world = createNotifyWorld({ limit: 1 });
    expect(smsResults(await dispatchEvent(world.deps, delivered()))).toEqual(["SENT"]);
    expect(smsResults(await dispatchEvent(world.deps, delivered()))).toEqual(["RATE_LIMITED"]);
    expect(world.sms.sent).toHaveLength(1);
  });

  it("is ignored by events without a customer text", async () => {
    const world = createNotifyWorld();
    const event = {
      type: "SUBSCRIPTION_ENDING",
      companyId: "company-a",
      payload: { endsOn: "2026-12-30", daysLeft: 23 },
      customer: { phone: "+998909999999", locale: "uz" },
    } as unknown as AnyEvent;
    await dispatchEvent(world.deps, event);
    expect(world.sms.sent).toHaveLength(0);
  });
});
