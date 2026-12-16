import type { PrismaClient } from "@prisma/client";

export interface TelegramPhoneRepo {
  /** The newest verified contact wins: a phone has one chat, and a chat has one phone. */
  save(phone: string, chatId: string, now: Date): Promise<void>;
  chatByPhone(phone: string): Promise<string | null>;
  /** The chat a signed-in user linked in settings. */
  linkedChat(companyId: string, userId: string): Promise<string | null>;
}

export function createPrismaTelegramPhoneRepo(db: PrismaClient): TelegramPhoneRepo {
  return {
    async save(phone, chatId, now) {
      await db.$transaction([
        db.telegramPhone.deleteMany({ where: { chatId, phone: { not: phone } } }),
        db.telegramPhone.upsert({
          where: { phone },
          create: { phone, chatId, verifiedAt: now },
          update: { chatId, verifiedAt: now },
        }),
      ]);
    },
    async chatByPhone(phone) {
      const row = await db.telegramPhone.findUnique({ where: { phone }, select: { chatId: true } });
      return row?.chatId ?? null;
    },
    async linkedChat(companyId, userId) {
      const link = await db.telegramLink.findFirst({
        where: { companyId, userId, isActive: true, chatId: { not: null } },
        select: { chatId: true },
      });
      return link?.chatId ?? null;
    },
  };
}

export interface MemoryTelegramPhoneRepo extends TelegramPhoneRepo {
  /** phone -> chatId */
  readonly rows: Map<string, string>;
  /** `${companyId}:${userId}` -> chatId */
  readonly links: Map<string, string>;
}

export function createMemoryTelegramPhoneRepo(): MemoryTelegramPhoneRepo {
  const rows = new Map<string, string>();
  const links = new Map<string, string>();
  return {
    rows,
    links,
    async save(phone, chatId) {
      for (const [other, chat] of rows) if (chat === chatId) rows.delete(other);
      rows.set(phone, chatId);
    },
    async chatByPhone(phone) {
      return rows.get(phone) ?? null;
    },
    async linkedChat(companyId, userId) {
      return links.get(`${companyId}:${userId}`) ?? null;
    },
  };
}
