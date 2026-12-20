import { Prisma, type PrismaClient } from "@prisma/client";
import type { TelegramRepo } from "./ports";

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

export function createPrismaTelegramRepo(db: PrismaClient): TelegramRepo {
  return {
    async saveCode(companyId, userId, codeHash, expiresAt) {
      const data = { linkTokenHash: codeHash, linkTokenExpiresAt: expiresAt, isActive: true };
      const updated = await db.telegramLink.updateMany({ where: { companyId, userId }, data });
      if (updated.count > 0) return;
      try {
        await db.telegramLink.create({ data: { ...data, companyId, userId } });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        // A parallel request created the row first.
        await db.telegramLink.updateMany({ where: { companyId, userId }, data });
      }
    },
    async status(companyId, userId, now) {
      const link = await db.telegramLink.findFirst({
        where: { companyId, userId },
        select: { chatId: true, isActive: true, linkTokenHash: true, linkTokenExpiresAt: true },
      });
      if (link === null) return { linked: false, pending: false };
      return {
        linked: link.isActive && link.chatId !== null,
        pending: link.linkTokenHash !== null && link.linkTokenExpiresAt !== null && link.linkTokenExpiresAt > now,
      };
    },
    async unlink(companyId, userId) {
      const result = await db.telegramLink.updateMany({
        where: { companyId, userId },
        data: { chatId: null, linkedAt: null, linkTokenHash: null, linkTokenExpiresAt: null },
      });
      return result.count;
    },
    async claim(codeHash, chatId, now) {
      const link = await db.telegramLink.findFirst({
        where: { linkTokenHash: codeHash, linkTokenExpiresAt: { gt: now } },
        select: { id: true, companyId: true, userId: true },
      });
      if (link === null) return { ok: false, reason: "INVALID" };
      const [company, user] = await Promise.all([
        db.company.findFirst({ where: { id: link.companyId, isActive: true, deletedAt: null }, select: { id: true } }),
        db.user.findFirst({ where: { id: link.userId, companyId: link.companyId, status: "ACTIVE" }, select: { id: true } }),
      ]);
      if (company === null || user === null) return { ok: false, reason: "INACTIVE" };
      try {
        // The hash is part of the condition, so two parallel claims cannot both win.
        const updated = await db.telegramLink.updateMany({
          where: { id: link.id, companyId: link.companyId, linkTokenHash: codeHash },
          data: { chatId, linkedAt: now, linkTokenHash: null, linkTokenExpiresAt: null, isActive: true },
        });
        if (updated.count === 0) return { ok: false, reason: "INVALID" };
      } catch (error) {
        if (isUniqueViolation(error)) return { ok: false, reason: "TAKEN" };
        throw error;
      }
      return { ok: true, companyId: link.companyId, userId: link.userId };
    },
    linksByChat(chatId) {
      return db.telegramLink.findMany({
        where: { chatId, isActive: true },
        select: { companyId: true, userId: true },
        take: 5,
      });
    },
  };
}