import { createECDH } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";

// Writes new keys into .env without printing them.
const current = existsSync(".env") ? readFileSync(".env", "utf8") : "";
if (/^PUSH_VAPID_PRIVATE_KEY=["']?[A-Za-z0-9_-]/m.test(current)) {
  console.error("VAPID keys already exist in .env; nothing changed");
  process.exit(1);
}
const ecdh = createECDH("prime256v1");
ecdh.generateKeys();
// getPrivateKey() drops leading zero bytes; VAPID needs exactly 32.
const rawPrivate = ecdh.getPrivateKey();
const privateKey = Buffer.concat([Buffer.alloc(32 - rawPrivate.length), rawPrivate]).toString("base64url");
appendFileSync(
  ".env",
  [
    "",
    `PUSH_VAPID_PUBLIC_KEY=${ecdh.getPublicKey("base64url")}`,
    `PUSH_VAPID_PRIVATE_KEY=${privateKey}`,
    "PUSH_VAPID_SUBJECT=mailto:admin@example.com",
    "",
  ].join("\n"),
);
console.log("Keys written to .env. Change PUSH_VAPID_SUBJECT to your address.");