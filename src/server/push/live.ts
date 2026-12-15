import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from "node:crypto";
import type { PushProvider, PushTarget } from "./provider";

const CURVE = "prime256v1";
const TIMEOUT_MS = 8000;
const TTL_SECONDS = 24 * 60 * 60;
const JWT_LIFETIME_SECONDS = 12 * 60 * 60;
/** Exact host or subdomain. Anything else is refused, so an endpoint cannot point inside our network. */
const PUSH_HOSTS = ["fcm.googleapis.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com"];

export interface VapidConfig {
  publicKey?: string | undefined;
  privateKey?: string | undefined;
  subject?: string | undefined;
}

export function vapidFromEnv(env: Readonly<Record<string, string | undefined>>): VapidConfig {
  return {
    publicKey: env.PUSH_VAPID_PUBLIC_KEY,
    privateKey: env.PUSH_VAPID_PRIVATE_KEY,
    subject: env.PUSH_VAPID_SUBJECT,
  };
}

/** Null when the keys are well formed and belong together. No network. */
export function checkVapid({ publicKey, privateKey, subject }: VapidConfig): string | null {
  if (!publicKey || !privateKey || !subject) return "NOT_CONFIGURED";
  if (!/^(mailto:|https:\/\/)/.test(subject)) return "BAD_SUBJECT";
  const pub = Buffer.from(publicKey, "base64url");
  const priv = Buffer.from(privateKey, "base64url");
  if (pub.length !== 65 || pub[0] !== 4 || priv.length !== 32) return "BAD_KEY_FORMAT";
  try {
    const ecdh = createECDH(CURVE);
    ecdh.setPrivateKey(priv);
    return ecdh.getPublicKey().equals(pub) ? null : "KEY_MISMATCH";
  } catch {
    return "BAD_KEY_FORMAT";
  }
}

export function isPushService(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return (
      url.protocol === "https:" &&
      url.port === "" &&
      PUSH_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))
    );
  } catch {
    return false;
  }
}

const hkdf = (ikm: Buffer, salt: Buffer, info: Buffer | string, length: number): Buffer =>
  Buffer.from(hkdfSync("sha256", ikm, salt, info, length));

function encrypt(target: PushTarget, payload: Buffer): Buffer {
  const receiver = Buffer.from(target.p256dh, "base64url");
  const auth = Buffer.from(target.auth, "base64url");
  const ecdh = createECDH(CURVE);
  const sender = ecdh.generateKeys();
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), receiver, sender]);
  const ikm = hkdf(ecdh.computeSecret(receiver), auth, info, 32);
  const salt = randomBytes(16);
  const cipher = createCipheriv(
    "aes-128-gcm",
    hkdf(ikm, salt, "Content-Encoding: aes128gcm\0", 16),
    hkdf(ikm, salt, "Content-Encoding: nonce\0", 12),
  );
  // 0x02 marks the last (and only) record.
  const sealed = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final()]);
  const header = Buffer.alloc(5);
  header.writeUInt32BE(4096, 0);
  header.writeUInt8(sender.length, 4);
  return Buffer.concat([salt, header, sender, sealed, cipher.getAuthTag()]);
}

const encode = (value: object): string => Buffer.from(JSON.stringify(value)).toString("base64url");

function authorization(config: VapidConfig, endpoint: string): string {
  const pub = Buffer.from(config.publicKey as string, "base64url");
  const key = createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      d: config.privateKey as string,
      x: pub.subarray(1, 33).toString("base64url"),
      y: pub.subarray(33).toString("base64url"),
    },
  });
  const claims = {
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + JWT_LIFETIME_SECONDS,
    sub: config.subject,
  };
  const unsigned = `${encode({ typ: "JWT", alg: "ES256" })}.${encode(claims)}`;
  const signature = sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${unsigned}.${signature.toString("base64url")}, k=${config.publicKey}`;
}

export function createLivePushProvider(config: VapidConfig, fetchImpl?: typeof fetch): PushProvider {
  return {
    name: "live",
    async send(target, message) {
      if (checkVapid(config) !== null || !isPushService(target.endpoint)) return "FAILED";
      try {
        const payload = Buffer.from(
          JSON.stringify({ title: message.title.slice(0, 100), body: message.body.slice(0, 500), url: message.url }),
        );
        const response = await (fetchImpl ?? fetch)(target.endpoint, {
          method: "POST",
          redirect: "error",
          headers: {
            authorization: authorization(config, target.endpoint),
            "content-encoding": "aes128gcm",
            "content-type": "application/octet-stream",
            ttl: String(TTL_SECONDS),
          },
          body: new Uint8Array(encrypt(target, payload)),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (response.status === 404 || response.status === 410) return "GONE";
        return response.ok ? "SENT" : "FAILED";
      } catch {
        return "FAILED";
      }
    },
  };
}