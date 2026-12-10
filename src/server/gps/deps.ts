import { prisma } from "@/lib/prisma";
import { getRedis } from "@/lib/redis";
import { getOrdersDeps } from "@/server/orders/deps";
import { publishPositions } from "@/server/realtime/bus";
import { hasFeature } from "@/server/plans/deps";
import type { GpsDeps } from "./ports";
import { createPrismaGpsRepo } from "./prisma-repo";
import { createRedisRateLimiter } from "./rate-limit";

let cached: GpsDeps | undefined;

export function getGpsDeps(): GpsDeps {
  if (cached !== undefined) return cached;
  const base = getOrdersDeps();
  cached = {
    sessions: base.sessions,
    users: base.users,
    engine: base.engine,
    audit: base.audit,
    now: base.now,
    get appUrl() {
      return base.appUrl;
    },
    repo: createPrismaGpsRepo(prisma),
    limiter: createRedisRateLimiter(getRedis),
    hasGps: (companyId) => hasFeature(companyId, "gps"),
    publish: publishPositions,
  };
  return cached;
}