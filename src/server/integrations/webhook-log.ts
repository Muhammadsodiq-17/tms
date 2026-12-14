import { Prisma, type PrismaClient } from "@prisma/client";

export const WEBHOOK_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export type WebhookStatus = "RECEIVED" | "PROCESSED" | "IGNORED" | "RATE_LIMITED" | "FAILED";

/** Ids and statuses only: no payloads. */
export interface WebhookLog {
  /** False for a duplicate. An event that FAILED earlier can be claimed again. */
  claim(provider: string, eventId: string, now: Date): Promise<boolean>;
  finish(provider: string, eventId: string, status: WebhookStatus): Promise<void>;
  /** Deletes rows older than the retention period. */
  purge(now: Date): Promise<number>;
}

export function createMemoryWebhookLog(): WebhookLog {
  const rows = new Map<string, { status: WebhookStatus; receivedAt: Date }>();
  return {
    async claim(provider, eventId, now) {
      const key = `${provider}:${eventId}`;
      const row = rows.get(key);
      if (row !== undefined && row.status !== "FAILED") return false;
      rows.set(key, { status: "RECEIVED", receivedAt: row?.receivedAt ?? now });
      return true;
    },
    async finish(provider, eventId, status) {
      const row = rows.get(`${provider}:${eventId}`);
      if (row !== undefined) row.status = status;
    },
    async purge(now) {
      let removed = 0;
      for (const [key, row] of rows) {
        if (now.getTime() - row.receivedAt.getTime() > WEBHOOK_RETENTION_MS) {
          rows.delete(key);
          removed += 1;
        }
      }
      return removed;
    },
  };
}

export function createPrismaWebhookLog(db: PrismaClient): WebhookLog {
  return {
    async claim(provider, eventId, now) {
      try {
        await db.webhookLog.create({ data: { provider, eventId, status: "RECEIVED", receivedAt: now } });
        return true;
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
      }
      const retried = await db.webhookLog.updateMany({
        where: { provider, eventId, status: "FAILED" },
        data: { status: "RECEIVED" },
      });
      return retried.count > 0;
    },
    async finish(provider, eventId, status) {
      await db.webhookLog.updateMany({ where: { provider, eventId }, data: { status } });
    },
    async purge(now) {
      const before = new Date(now.getTime() - WEBHOOK_RETENTION_MS);
      const result = await db.webhookLog.deleteMany({ where: { receivedAt: { lt: before } } });
      return result.count;
    },
  };
}