import { PrismaClient } from "@prisma/client";
import { Redis } from "ioredis";
import { DEMO_COMPANY_ID } from "../src/lib/defaults";
import { SESSION_TTL_SECONDS, hashToken, newToken } from "../src/server/auth/session";

/**
 * CI and local e2e only. Creates a session in Redis for the demo company's OWNER (made by `prisma db seed`) and
 * prints the cookie value, and nothing else, to stdout. It refuses to run against any database other than the
 * e2e one, so it cannot hand out a session for a real installation.
 */
const E2E_DATABASE_NAME = "yolnoma_e2e";

function requireEnv(name: string): string {
  const value = process.env[name] ?? "";
  if (value === "") throw new Error(`${name} is not set`);
  return value;
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production") throw new Error("refused in production");
  const databaseUrl = requireEnv("DATABASE_URL");
  const redisUrl = requireEnv("REDIS_URL");
  if (new URL(databaseUrl).pathname !== `/${E2E_DATABASE_NAME}`) throw new Error("not the e2e database");

  const db = new PrismaClient();
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: 1, lazyConnect: true });
  try {
    const owner = await db.user.findFirst({
      where: { companyId: DEMO_COMPANY_ID, role: "OWNER", status: "ACTIVE" },
      select: { id: true },
    });
    if (owner === null) throw new Error("no active OWNER in the demo company (run prisma db seed first)");

    const token = newToken();
    await redis.connect();
    await redis.set(
      `session:${hashToken(token)}`,
      JSON.stringify({ userId: owner.id, createdAt: new Date().toISOString() }),
      "EX",
      SESSION_TTL_SECONDS,
    );
    process.stdout.write(`${token}\n`);
  } finally {
    redis.disconnect();
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(`e2e session failed: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exit(1);
});