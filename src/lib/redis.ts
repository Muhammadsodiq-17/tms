import { Redis } from "ioredis";
import { getEnv } from "./env";

const globalForRedis = globalThis as unknown as { redis: Redis | undefined };

/** Lazy singleton: nothing connects until the first command. */
export function getRedis(): Redis {
  if (!globalForRedis.redis) {
    globalForRedis.redis = new Redis(getEnv().REDIS_URL, {
      maxRetriesPerRequest: null,
      lazyConnect: true,
    });
  }
  return globalForRedis.redis;
}