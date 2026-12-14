import { loadEnvConfig } from "@next/env";
import { callTelegram } from "../src/server/telegram/live";

// Usage: npx tsx scripts/telegram-webhook.ts set https://host | info | delete
async function main(): Promise<void> {
  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
  const options = { token: process.env.TELEGRAM_BOT_TOKEN };
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  const [action, base] = process.argv.slice(2);

  if (!options.token) throw new Error("TELEGRAM_BOT_TOKEN is not set");

  if (action === "set") {
    if (!base?.startsWith("https://")) throw new Error("An https:// base URL is required");
    if (!secret) throw new Error("TELEGRAM_WEBHOOK_SECRET is not set");
    const reply = await callTelegram(options, "setWebhook", {
      url: new URL("/api/telegram/webhook", base).toString(),
      secret_token: secret,
      allowed_updates: ["message"],
    });
    if (!reply.ok) throw new Error("setWebhook failed");
    console.log("Webhook set");
    return;
  }
  if (action === "info" || action === "delete") {
    const reply = await callTelegram(options, action === "info" ? "getWebhookInfo" : "deleteWebhook");
    if (!reply.ok) throw new Error(`${action} failed`);
    console.log(reply.result);
    return;
  }
  throw new Error("Use: set <https-url> | info | delete");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "failed");
  process.exit(1);
});