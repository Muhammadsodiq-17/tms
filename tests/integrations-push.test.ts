import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { parseEnv } from "@/lib/env";
import { SESSION_COOKIE } from "@/server/auth/session";
import { handleCheckIntegrations, type IntegrationAdminDeps } from "@/server/integrations/handlers";
import { checkVapid, createLivePushProvider } from "@/server/push/live";

function keyPair() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return ecdh;
}

// getPrivateKey() drops leading zero bytes (about 1 in 256 keys); pad back to 32.
function privateKeyOf(ecdh: ReturnType<typeof createECDH>): string {
  const raw = ecdh.getPrivateKey();
  return Buffer.concat([Buffer.alloc(32 - raw.length), raw]).toString("base64url");
}

const server = keyPair();
const config = {
  publicKey: server.getPublicKey("base64url"),
  privateKey: privateKeyOf(server),
  subject: "mailto:test@example.test",
};
const browser = keyPair();
const auth = randomBytes(16);
const target = {
  endpoint: "https://fcm.googleapis.com/fcm/send/abc",
  p256dh: browser.getPublicKey("base64url"),
  auth: auth.toString("base64url"),
};
const message = { title: "Salom", body: "Matn", url: null };
const answering = (status: number) => vi.fn<typeof fetch>(async () => new Response(null, { status }));
const hkdf = (ikm: Buffer, salt: Buffer, info: Buffer | string, length: number) =>
  Buffer.from(hkdfSync("sha256", ikm, salt, info, length));

describe("live web push", () => {
  it("encrypts for the browser and signs with VAPID", async () => {
    const fetchImpl = answering(201);
    expect(await createLivePushProvider(config, fetchImpl).send(target, message)).toBe("SENT");

    const init = fetchImpl.mock.calls[0]?.[1];
    const body = Buffer.from(init?.body as Uint8Array);
    const salt = body.subarray(0, 16);
    const sender = body.subarray(21, 21 + body.readUInt8(20));
    const sealed = body.subarray(21 + sender.length);
    const info = Buffer.concat([Buffer.from("WebPush: info\0"), browser.getPublicKey(), sender]);
    const ikm = hkdf(browser.computeSecret(sender), auth, info, 32);
    const decipher = createDecipheriv(
      "aes-128-gcm",
      hkdf(ikm, salt, "Content-Encoding: aes128gcm\0", 16),
      hkdf(ikm, salt, "Content-Encoding: nonce\0", 12),
    );
    decipher.setAuthTag(sealed.subarray(-16));
    const plain = Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]);
    expect(JSON.parse(plain.subarray(0, -1).toString("utf8"))).toEqual(message);

    const header = new Headers(init?.headers).get("authorization") ?? "";
    const [head, claims, signature] = (header.match(/t=([^,]+)/)?.[1] ?? "").split(".");
    const point = server.getPublicKey();
    const key = createPublicKey({
      format: "jwk",
      key: {
        kty: "EC",
        crv: "P-256",
        x: point.subarray(1, 33).toString("base64url"),
        y: point.subarray(33).toString("base64url"),
      },
    });
    const signed = Buffer.from(`${head}.${claims}`);
    const raw = Buffer.from(signature ?? "", "base64url");
    expect(verify("sha256", signed, { key, dsaEncoding: "ieee-p1363" }, raw)).toBe(true);
  });

  it.each([
    [404, "GONE"],
    [410, "GONE"],
    [500, "FAILED"],
  ])("maps status %i to %s", async (status, result) => {
    expect(await createLivePushProvider(config, answering(status)).send(target, message)).toBe(result);
  });

  it("refuses unknown hosts and missing keys without a request", async () => {
    const fetchImpl = answering(201);
    const internal = { ...target, endpoint: "https://localhost/x" };
    expect(await createLivePushProvider(config, fetchImpl).send(internal, message)).toBe("FAILED");
    expect(await createLivePushProvider({}, fetchImpl).send(target, message)).toBe("FAILED");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("accepts keys whose private part starts with zero bytes", () => {
    for (let index = 0; index < 300; index += 1) {
      const random = keyPair();
      const cfg = { publicKey: random.getPublicKey("base64url"), privateKey: privateKeyOf(random), subject: "mailto:test@example.test" };
      expect(checkVapid(cfg)).toBeNull();
    }
    for (const zeros of [1, 2]) {
      const forced = createECDH("prime256v1");
      forced.setPrivateKey(Buffer.concat([Buffer.alloc(zeros), Buffer.from([1]), randomBytes(31 - zeros)]));
      const cfg = { publicKey: forced.getPublicKey("base64url"), privateKey: privateKeyOf(forced), subject: "mailto:test@example.test" };
      expect(Buffer.from(cfg.privateKey, "base64url")).toHaveLength(32);
      expect(checkVapid(cfg)).toBeNull();
    }
  });

  it("checks the keys and stops startup when they are missing", () => {
    expect(checkVapid(config)).toBeNull();
    expect(checkVapid({ ...config, publicKey: keyPair().getPublicKey("base64url") })).toBe("KEY_MISMATCH");
    expect(() =>
      parseEnv({
        DATABASE_URL: "postgresql://localhost:5432/test",
        REDIS_URL: "redis://localhost:6379",
        APP_URL: "http://localhost:3000",
        SESSION_SECRET: "test-only-".padEnd(64, "x"),
        PUSH_PROVIDER: "live",
      }),
    ).toThrow(/PUSH_VAPID_PRIVATE_KEY/);
  });
});

describe("integration check route", () => {
  const APP = "http://localhost:3000";

  it.each([
    ["SUPERADMIN", null, 200, 1],
    ["OWNER", "company-a", 403, 0],
  ])("for %s", async (role, companyId, status, calls) => {
    const check = vi.fn(async () => null);
    const deps = {
      appUrl: APP,
      sessions: { read: async () => ({ userId: "u" }) },
      users: { findById: async () => ({ id: "u", role, companyId, status: "ACTIVE" }) },
      env: () => ({ TELEGRAM_PROVIDER: "live" }),
      checks: { telegram: check },
      purgeWebhookLogs: async () => 0,
    } as unknown as IntegrationAdminDeps;
    const request = new Request(`${APP}/api/admin/integrations`, {
      method: "POST",
      headers: { origin: APP, cookie: `${SESSION_COOKIE}=u` },
    });
    expect((await handleCheckIntegrations(request, deps)).status).toBe(status);
    expect(check).toHaveBeenCalledTimes(calls);
  });
});