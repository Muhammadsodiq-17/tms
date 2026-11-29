import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { SESSION_COOKIE, SIGNUP_COOKIE } from "@/lib/auth-paths";
import type { KeyValueStore } from "@/server/kv";

export { SESSION_COOKIE, SIGNUP_COOKIE };

export const SESSION_TTL_SECONDS = 14 * 24 * 60 * 60;
export const SIGNUP_TICKET_TTL_SECONDS = 15 * 60;

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// ───────────── Cookies ─────────────

export interface CookieOptions {
  maxAgeSeconds: number;
  secure: boolean;
  httpOnly?: boolean;
}

export function buildCookie(name: string, value: string, options: CookieOptions): string {
  const parts = [`${name}=${value}`, "Path=/", `Max-Age=${options.maxAgeSeconds}`, "SameSite=Lax"];
  if (options.httpOnly !== false) parts.push("HttpOnly");
  if (options.secure) parts.push("Secure");
  return parts.join("; ");
}

export function buildClearedCookie(name: string, secure: boolean): string {
  return buildCookie(name, "", { maxAgeSeconds: 0, secure });
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (header === null) return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return null;
}

export function readSessionToken(request: Request): string | null {
  return readCookie(request, SESSION_COOKIE);
}

// ───────────── Sessions (Redis-backed, opaque token, only its hash is stored) ─────────────

export interface SessionStore {
  create(userId: string): Promise<{ token: string; expiresAt: Date }>;
  read(token: string): Promise<{ userId: string } | null>;
  destroy(token: string): Promise<void>;
}

export interface SessionStoreOptions {
  kv: KeyValueStore;
  ttlSeconds?: number;
  now?: () => Date;
}

const storedSession = z.object({ userId: z.string().min(1) });

export function createSessionStore(options: SessionStoreOptions): SessionStore {
  const { kv } = options;
  const ttlSeconds = options.ttlSeconds ?? SESSION_TTL_SECONDS;
  const now = options.now ?? ((): Date => new Date());
  const key = (token: string): string => `session:${hashToken(token)}`;

  return {
    async create(userId) {
      const token = newToken();
      await kv.set(key(token), JSON.stringify({ userId, createdAt: now().toISOString() }), ttlSeconds);
      return { token, expiresAt: new Date(now().getTime() + ttlSeconds * 1000) };
    },
    async read(token) {
      if (!TOKEN_PATTERN.test(token)) return null;
      const raw = await kv.get(key(token));
      if (raw === null) return null;
      try {
        const parsed = storedSession.safeParse(JSON.parse(raw));
        return parsed.success ? { userId: parsed.data.userId } : null;
      } catch {
        return null;
      }
    },
    async destroy(token) {
      if (TOKEN_PATTERN.test(token)) await kv.del(key(token));
    },
  };
}

// ───────────── Signup tickets: proof of a verified phone, single use ─────────────

export async function createSignupTicket(kv: KeyValueStore, phone: string): Promise<string> {
  const token = newToken();
  await kv.set(`signup:${hashToken(token)}`, phone, SIGNUP_TICKET_TTL_SECONDS);
  return token;
}

export async function consumeSignupTicket(kv: KeyValueStore, token: string): Promise<string | null> {
  if (!TOKEN_PATTERN.test(token)) return null;
  const key = `signup:${hashToken(token)}`;
  const phone = await kv.get(key);
  if (phone === null) return null;
  await kv.del(key);
  return phone;
}