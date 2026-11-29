import { describe, expect, it } from "vitest";
import { createMemoryKv } from "@/server/kv";
import {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  buildClearedCookie,
  buildCookie,
  consumeSignupTicket,
  createSessionStore,
  createSignupTicket,
  hashToken,
  newToken,
  readCookie,
  readSessionToken,
} from "./session";

function setup() {
  const clock = { value: 1_000_000 };
  const kv = createMemoryKv(() => clock.value);
  const sessions = createSessionStore({ kv, now: () => new Date(clock.value) });
  return { clock, kv, sessions };
}

describe("session store", () => {
  it("creates, reads and destroys a session", async () => {
    const { sessions } = setup();
    const { token } = await sessions.create("user_1");
    expect(await sessions.read(token)).toEqual({ userId: "user_1" });
    await sessions.destroy(token);
    expect(await sessions.read(token)).toBeNull();
  });

  it("stores only a hash of the token", async () => {
    const { kv, sessions } = setup();
    const { token } = await sessions.create("user_1");
    expect(await kv.get(`session:${token}`)).toBeNull();
    expect(await kv.get(`session:${hashToken(token)}`)).not.toBeNull();
  });

  it("issues a fresh token for every login", async () => {
    const { sessions } = setup();
    const first = await sessions.create("user_1");
    const second = await sessions.create("user_1");
    expect(first.token).not.toBe(second.token);
    expect(newToken()).toHaveLength(43);
  });

  it("expires after the ttl", async () => {
    const { clock, sessions } = setup();
    const { token, expiresAt } = await sessions.create("user_1");
    expect(expiresAt.getTime()).toBe(clock.value + SESSION_TTL_SECONDS * 1000);
    clock.value += SESSION_TTL_SECONDS * 1000;
    expect(await sessions.read(token)).toBeNull();
  });

  it("rejects malformed tokens without touching storage", async () => {
    const { sessions } = setup();
    expect(await sessions.read("short")).toBeNull();
    expect(await sessions.read(`${"a".repeat(42)}!`)).toBeNull();
    await expect(sessions.destroy("short")).resolves.toBeUndefined();
  });

  it("ignores corrupt stored values", async () => {
    const { kv, sessions } = setup();
    const token = newToken();
    await kv.set(`session:${hashToken(token)}`, "not json", 60);
    expect(await sessions.read(token)).toBeNull();
  });
});

describe("cookies", () => {
  it("builds an httpOnly, sameSite session cookie, secure in production", () => {
    const cookie = buildCookie(SESSION_COOKIE, "abc", { maxAgeSeconds: 60, secure: true });
    expect(cookie).toBe("tms_session=abc; Path=/; Max-Age=60; SameSite=Lax; HttpOnly; Secure");
    expect(buildCookie(SESSION_COOKIE, "abc", { maxAgeSeconds: 60, secure: false })).not.toContain("Secure");
  });

  it("can build a readable cookie and a clearing cookie", () => {
    expect(buildCookie("tms_locale", "ru", { maxAgeSeconds: 5, secure: false, httpOnly: false })).not.toContain("HttpOnly");
    expect(buildClearedCookie(SESSION_COOKIE, true)).toContain("Max-Age=0");
  });

  it("reads cookies from the request header", () => {
    const request = new Request("http://x", { headers: { cookie: "a=1; tms_session=tok; b=2" } });
    expect(readCookie(request, "b")).toBe("2");
    expect(readSessionToken(request)).toBe("tok");
    expect(readCookie(request, "missing")).toBeNull();
    expect(readSessionToken(new Request("http://x"))).toBeNull();
  });
});

describe("signup tickets", () => {
  it("are single use", async () => {
    const { kv } = setup();
    const ticket = await createSignupTicket(kv, "+998901234567");
    expect(await consumeSignupTicket(kv, ticket)).toBe("+998901234567");
    expect(await consumeSignupTicket(kv, ticket)).toBeNull();
  });

  it("expire after 15 minutes and reject junk", async () => {
    const { clock, kv } = setup();
    const ticket = await createSignupTicket(kv, "+998901234567");
    clock.value += 15 * 60 * 1000;
    expect(await consumeSignupTicket(kv, ticket)).toBeNull();
    expect(await consumeSignupTicket(kv, "junk")).toBeNull();
  });
});