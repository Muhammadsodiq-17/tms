import { prisma } from "@/lib/prisma";
import { getRedis } from "@/lib/redis";
import { handleHealth } from "@/server/health/handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(): Promise<Response> {
  return handleHealth({
    pingDatabase: async () => {
      await prisma.$queryRaw`SELECT 1`;
    },
    pingRedis: async () => {
      const reply = await getRedis().ping();
      if (reply !== "PONG") throw new Error("unexpected reply");
    },
  });
}