import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { createPrismaNotificationRepo } from "./prisma-repo";

function recordingDb() {
  const calls: Array<{ name: string; args: unknown }> = [];
  const model = (name: string) =>
    new Proxy(
      {},
      {
        get: (_target, method: string) => async (args: unknown) => {
          calls.push({ name: `${name}.${method}`, args });
          if (method === "findMany") return [];
          if (method === "findFirst") return null;
          if (method === "count") return 0;
          return { count: 1 };
        },
      },
    );
  const db = {
    notification: model("notification"),
    notificationPreference: model("notificationPreference"),
    smsLog: model("smsLog"),
    pushSubscription: model("pushSubscription"),
    telegramLink: model("telegramLink"),
  };
  return { db: db as unknown as PrismaClient, calls };
}

describe("Prisma notification repository tenant scope", () => {
  it("puts the companyId into every query", async () => {
    const { db, calls } = recordingDb();
    const repo = createPrismaNotificationRepo(db);
    const now = new Date();
    const subscription = { endpoint: "https://push.example.test/1", p256dh: "k", auth: "a" };

    await repo.create("company-a", { userId: "u", type: "T", title: "t", body: "b", data: {}, now });
    await repo.list("company-a", "u", { unreadOnly: true, limit: 10, before: now });
    await repo.unreadCount("company-a", "u");
    await repo.markRead("company-a", "u", ["n1"], now);
    await repo.markAllRead("company-a", "u", now);
    await repo.preferences("company-a", "u");
    await repo.setPreference("company-a", "u", "SMS", true);
    await repo.logSms("company-a", {
      userId: "u",
      toPhone: "+998901234567",
      templateKey: "T",
      status: "SENT",
      provider: "stub",
      providerMessageId: null,
      errorMessage: null,
      sentAt: now,
    });
    await repo.pushSubscriptions("company-a", "u");
    await repo.addPushSubscription("company-a", "u", subscription, 10);
    await repo.removePushSubscription("company-a", "u", subscription.endpoint);
    await repo.removePushSubscriptionById("company-a", "p1");
    await repo.telegramChat("company-a", "u");

    expect(calls.length).toBeGreaterThanOrEqual(14);
    for (const call of calls) {
      expect(JSON.stringify(call.args), call.name).toContain('"companyId":"company-a"');
    }
  });

  it("scopes per-user reads and writes to the user as well", async () => {
    const { db, calls } = recordingDb();
    const repo = createPrismaNotificationRepo(db);
    await repo.list("company-a", "user-1", { unreadOnly: false, limit: 5, before: null });
    await repo.markAllRead("company-a", "user-1", new Date());
    for (const call of calls) expect(JSON.stringify(call.args), call.name).toContain('"userId":"user-1"');
  });

  it("only stores the hash-addressed endpoint for a user's own subscriptions", async () => {
    const { db, calls } = recordingDb();
    await createPrismaNotificationRepo(db).addPushSubscription(
      "company-a",
      "user-1",
      { endpoint: "https://push.example.test/1", p256dh: "k", auth: "a" },
      10,
    );
    const create = calls.find((call) => call.name === "pushSubscription.create");
    expect(JSON.stringify(create?.args)).toMatch(/"endpointHash":"[0-9a-f]{64}"/);
  });
});
