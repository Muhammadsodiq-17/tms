import type { Redis } from "ioredis";
import type { RateLimiter } from "@/server/gps/rate-limit";

/** Per order, recipient and channel. */
export const NOTIFY_LIMIT = 6;
export const NOTIFY_WINDOW_MS = 60 * 60 * 1000;
/** Telegram bot commands per chat. */
export const BOT_LIMIT = 60;

export function createRedisLimiter(
  redis: () => Pick<Redis, "multi">,
  prefix: string,
  limit: number,
  windowMs: number,
  now: () => number = Date.now,
): RateLimiter {
  return {
    async hit(key) {
      const bucket = `${prefix}:${key}:${Math.floor(now() / windowMs)}`;
      const result = await redis().multi().incr(bucket).expire(bucket, Math.ceil((windowMs * 2) / 1000)).exec();
      const first = result?.[0];
      if (first === undefined || first[0] !== null) throw new Error("rate limiter unavailable");
      return Number(first[1]) <= limit;
    },
  };
}

export function createMemoryLimiter(
  limit: number,
  windowMs: number = NOTIFY_WINDOW_MS,
  now: () => number = Date.now,
): RateLimiter {
  const counts = new Map<string, number>();
  return {
    async hit(key) {
      const bucket = `${key}:${Math.floor(now() / windowMs)}`;
      const count = (counts.get(bucket) ?? 0) + 1;
      counts.set(bucket, count);
      return count <= limit;
    },
  };
}
