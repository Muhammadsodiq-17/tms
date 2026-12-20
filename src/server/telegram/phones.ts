import type { PrismaClient } from "@prisma/client";

/** A shared contact proves the phone for this long; after that the contact has to be shared again. */
export const PHONE_VERIFICATION_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;

/** Without `now` no age check is made. */
export function isStillVerified(verifiedAt: Date, now: Date | undefined): boolean {
  return now === undefined || now.getTime() - verifiedAt.getTime() <= PHONE_VERIFICATION_MAX_AGE_MS;
}

export interface TelegramPhoneRepo {
  /** The newest verified contact wins: a phone has one chat, and a chat has one phone. */
  save(phone: string, chatId: string, now: Date): Promise<void>;
  /**
   * The chat that shared this phone. With `now`, a contact shared more than 90 days earlier no longer counts:
   * the user has to share it again in the bot. Without `now` no age check is made (tests only).
   */
  chatByPhone(phone: string, now?: Date): Promise<string | null>;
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
    async chatByPhone(phone, now) {
      const row = await db.telegramPhone.findUnique({ where: { phone }, select: { chatId: true, verifiedAt: true } });
      if (row === null) return null;
      return isStillVerified(row.verifiedAt, now) ? row.chatId : null;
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
  /** phone -> when the contact was shared */
  readonly verified: Map<string, Date>;
  /** `${companyId}:${userId}` -> chatId */
  readonly links: Map<string, string>;
}

export function createMemoryTelegramPhoneRepo(): MemoryTelegramPhoneRepo {
  const rows = new Map<string, string>();
  const verified = new Map<string, Date>();
  const links = new Map<string, string>();
  return {
    rows,
    verified,
    links,
    async save(phone, chatId, now) {
      for (const [other, chat] of rows) {
        if (chat === chatId) {
          rows.delete(other);
          verified.delete(other);
        }
      }
      rows.set(phone, chatId);
      verified.set(phone, now);
    },
    async chatByPhone(phone, now) {
      const chatId = rows.get(phone);
      if (chatId === undefined) return null;
      const verifiedAt = verified.get(phone);
      return verifiedAt === undefined || isStillVerified(verifiedAt, now) ? chatId : null;
    },
    async linkedChat(companyId, userId) {
      return links.get(`${companyId}:${userId}`) ?? null;
    },
  };
}
