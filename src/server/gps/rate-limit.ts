import type { Redis } from "ioredis";

export interface RateLimiter {
  /** Counts one request; false when the caller is over the limit for the current window. */
  hit(key: string): Promise<boolean>;
}

export const INGEST_LIMIT = 60;
export const INGEST_WINDOW_MS = 60_000;

export function createRedisRateLimiter(
  redis: () => Pick<Redis, "multi">,
  limit: number = INGEST_LIMIT,
  windowMs: number = INGEST_WINDOW_MS,
  now: () => number = Date.now,
): RateLimiter {
  return {
    async hit(key) {
      const bucket = `rate:gps:${key}:${Math.floor(now() / windowMs)}`;
      const result = await redis().multi().incr(bucket).expire(bucket, Math.ceil((windowMs * 2) / 1000)).exec();
      const first = result?.[0];
      if (first === undefined || first[0] !== null) throw new Error("rate limiter unavailable");
      return Number(first[1]) <= limit;
    },
  };
}

export function createMemoryRateLimiter(limit: number = INGEST_LIMIT): RateLimiter {
  const counts = new Map<string, number>();
  return {
    async hit(key) {
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return count <= limit;
    },
  };
}