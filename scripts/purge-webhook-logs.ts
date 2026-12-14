import { loadEnvConfig } from "@next/env";
import { PrismaClient } from "@prisma/client";
import { createPrismaWebhookLog } from "../src/server/integrations/webhook-log";

// Run daily from cron.
async function main(): Promise<void> {
  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
  const db = new PrismaClient();
  try {
    console.log(`Removed ${await createPrismaWebhookLog(db).purge(new Date())} webhook log rows`);
  } finally {
    await db.$disconnect();
  }
}

main().catch(() => {
  console.error("Purge failed");
  process.exit(1);
});