import { Prisma, type PrismaClient } from "@prisma/client";
import { hashToken } from "@/server/auth/session";
import type { NotificationRepo } from "./ports";

const rowSelect = { id: true, type: true, title: true, body: true, data: true, readAt: true, createdAt: true } as const;

export function createPrismaNotificationRepo(db: PrismaClient): NotificationRepo {
  return {
    async create(companyId, input) {
      await db.notification.create({
        data: {
          companyId,
          userId: input.userId,
          channel: "IN_APP",
          type: input.type,
          title: input.title,
          body: input.body,
          data: input.data,
          sentAt: input.now,
        },
      });
    },
    list(companyId, userId, query) {
      return db.notification.findMany({
        where: {
          companyId,
          userId,
          ...(query.unreadOnly ? { readAt: null } : {}),
          ...(query.before === null ? {} : { createdAt: { lt: query.before } }),
        },
        orderBy: { createdAt: "desc" },
        take: query.limit,
        select: rowSelect,
      });
    },
    unreadCount(companyId, userId) {
      return db.notification.count({ where: { companyId, userId, readAt: null } });
    },
    async markRead(companyId, userId, ids, now) {
      const result = await db.notification.updateMany({
        where: { companyId, userId, id: { in: [...ids] }, readAt: null },
        data: { readAt: now },
      });
      return result.count;
    },
    async markAllRead(companyId, userId, now) {
      const result = await db.notification.updateMany({
        where: { companyId, userId, readAt: null },
        data: { readAt: now },
      });
      return result.count;
    },
    preferences(companyId, userId) {
      return db.notificationPreference.findMany({ where: { companyId, userId }, select: { channel: true, enabled: true } });
    },
    async setPreference(companyId, userId, channel, enabled) {
      await db.notificationPreference.upsert({
        where: { userId_channel: { userId, channel } },
        create: { companyId, userId, channel, enabled },
        update: { enabled },
      });
    },
    async logSms(companyId, entry) {
      await db.smsLog.create({ data: { ...entry, companyId } });
    },
    pushSubscriptions(companyId, userId) {
      return db.pushSubscription.findMany({
        where: { companyId, userId },
        select: { id: true, endpoint: true, p256dh: true, auth: true },
      });
    },
    async addPushSubscription(companyId, userId, input, max) {
      const endpointHash = hashToken(input.endpoint);
      const existing = await db.pushSubscription.findFirst({
        where: { companyId, userId, endpointHash },
        select: { id: true },
      });
      if (existing !== null) {
        await db.pushSubscription.updateMany({
          where: { id: existing.id, companyId },
          data: { endpoint: input.endpoint, p256dh: input.p256dh, auth: input.auth },
        });
        return "OK";
      }
      if ((await db.pushSubscription.count({ where: { companyId, userId } })) >= max) return "LIMIT";
      try {
        await db.pushSubscription.create({ data: { companyId, userId, endpointHash, ...input } });
      } catch (error) {
        // A parallel request stored the same endpoint first.
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
      }
      return "OK";
    },
    async removePushSubscription(companyId, userId, endpoint) {
      const result = await db.pushSubscription.deleteMany({
        where: { companyId, userId, endpointHash: hashToken(endpoint) },
      });
      return result.count;
    },
    async removePushSubscriptionById(companyId, id) {
      await db.pushSubscription.deleteMany({ where: { companyId, id } });
    },
    async telegramChat(companyId, userId) {
      const link = await db.telegramLink.findFirst({
        where: { companyId, userId, isActive: true, chatId: { not: null } },
        select: { chatId: true },
      });
      return link === null ? null : link.chatId;
    },
  };
}
