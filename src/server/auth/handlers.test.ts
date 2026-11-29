import { describe, expect, it } from "vitest";
import {
  bodyOf,
  cookieFromResponse,
  createTestWorld,
  jsonRequest,
  type TestWorld,
} from "../../../tests/helpers/memory";
import { handleLogout, handleMe, handleRequestOtp, handleVerifyOtp } from "./handlers";
import { hashToken, newToken } from "./session";

const PHONE = "+998901234567";

async function requestCode(world: TestWorld, phone = PHONE, ip = "1.1.1.1"): Promise<Response> {
  return handleRequestOtp(jsonRequest("POST", "/api/auth/request-otp", { body: { phone }, ip }), world.deps);
}

async function verify(world: TestWorld, body: Record<string, unknown>, ip = "1.1.1.1"): Promise<Response> {
  return handleVerifyOtp(jsonRequest("POST", "/api/auth/verify-otp", { body, ip }), world.deps);
}

async function loginAs(world: TestWorld, phone: string, ip: string): Promise<string> {
  await requestCode(world, phone, ip);
  const response = await verify(world, { phone, code: world.lastCode(phone) }, ip);
  const cookie = cookieFromResponse(response, "tms_session");
  if (cookie === null) throw new Error("login failed");
  return cookie;
}

describe("request-otp", () => {
  it("sends a code to a valid, normalised phone", async () => {
    const world = createTestWorld();
    const response = await handleRequestOtp(
      jsonRequest("POST", "/api/auth/request-otp", { body: { phone: "+998 90 123 45 67" } }),
      world.deps,
    );
    expect(response.status).toBe(200);
    expect(await bodyOf(response)).toEqual({ ok: true, expiresInSeconds: 300 });
    expect(world.smsOutbox).toHaveLength(1);
    expect(world.smsOutbox[0]?.phone).toBe(PHONE);
    expect(world.smsOutbox[0]?.code).toMatch(/^[0-9]{6}$/);
  });

  it("answers identically for known and unknown phones", async () => {
    const world = createTestWorld();
    world.addUser({ companyId: null, role: "SUPERADMIN", phone: PHONE });
    const known = await bodyOf(await requestCode(world));
    const unknown = await bodyOf(await requestCode(world, "+998907654321", "2.2.2.2"));
    expect(known).toEqual(unknown);
  });

  it.each(["12345", "+7 912 345 67 89", "", "abc"])("rejects the invalid phone %j", async (phone) => {
    const world = createTestWorld();
    expect((await requestCode(world, phone)).status).toBe(400);
    expect(world.smsOutbox).toHaveLength(0);
  });

  it("rejects a foreign origin and a non-json body", async () => {
    const world = createTestWorld();
    const foreign = jsonRequest("POST", "/x", { body: { phone: PHONE }, origin: "https://evil.example" });
    expect((await handleRequestOtp(foreign, world.deps)).status).toBe(403);
    const text = jsonRequest("POST", "/x", { body: { phone: PHONE }, contentType: "text/plain" });
    expect((await handleRequestOtp(text, world.deps)).status).toBe(415);
  });

  it("limits requests to 3 per phone in 10 minutes, then recovers", async () => {
    const world = createTestWorld();
    for (let index = 0; index < 3; index += 1) expect((await requestCode(world)).status).toBe(200);
    const denied = await requestCode(world);
    expect(denied.status).toBe(429);
    expect(Number(denied.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await bodyOf(denied)).error).toMatchObject({ code: "RATE_LIMITED" });
    world.clock.value += 600_000;
    expect((await requestCode(world)).status).toBe(200);
  });

  it("limits one IP to 10 requests in 10 minutes across phones", async () => {
    const world = createTestWorld();
    for (let index = 0; index < 10; index += 1) {
      expect((await requestCode(world, `+99890100${String(index).padStart(4, "0")}`, "7.7.7.7")).status).toBe(200);
    }
    expect((await requestCode(world, "+998905550000", "7.7.7.7")).status).toBe(429);
    expect((await requestCode(world, "+998905550000", "8.8.8.8")).status).toBe(200);
  });

  it("reports an SMS failure without leaking the code", async () => {
    const world = createTestWorld();
    world.smsState.fail = true;
    const response = await requestCode(world);
    expect(response.status).toBe(503);
    expect((await bodyOf(response)).error).toEqual({ code: "SMS_UNAVAILABLE" });
  });
});

describe("verify-otp: login", () => {
  it("logs an existing active user in and sets an httpOnly session cookie", async () => {
    const world = createTestWorld();
    const { companyId, ownerId } = world.addCompany("A", PHONE);
    await requestCode(world);
    const response = await verify(world, { phone: PHONE, code: world.lastCode(PHONE) });
    expect(response.status).toBe(200);
    expect(await bodyOf(response)).toMatchObject({ status: "AUTHENTICATED", user: { id: ownerId, role: "OWNER" } });
    const setCookie = response.headers.getSetCookie().find((header) => header.startsWith("tms_session="));
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");

    const cookie = cookieFromResponse(response, "tms_session");
    expect(cookie).not.toBeNull();
    const me = await bodyOf(await handleMe(jsonRequest("GET", "/api/auth/me", { cookie: cookie ?? "" }), world.deps));
    expect(me).toMatchObject({ user: { id: ownerId }, company: { id: companyId, name: "A" } });
  });

  it("issues a new session token on every login", async () => {
    const world = createTestWorld();
    world.addCompany("A", PHONE);
    const first = await loginAs(world, PHONE, "1.1.1.1");
    const second = await loginAs(world, PHONE, "2.2.2.2");
    expect(first).not.toBe(second);
  });

  it("marks the cookie Secure in production", async () => {
    const world = createTestWorld();
    world.addCompany("A", PHONE);
    await requestCode(world);
    const production = { ...world.deps, isProduction: true };
    const response = await handleVerifyOtp(
      jsonRequest("POST", "/x", { body: { phone: PHONE, code: world.lastCode(PHONE) }, ip: "1.1.1.1" }),
      production,
    );
    expect(response.headers.getSetCookie().find((header) => header.startsWith("tms_session="))).toContain("Secure");
  });

  it("lets SUPERADMIN log in by phone", async () => {
    const world = createTestWorld();
    world.addUser({ companyId: null, role: "SUPERADMIN", phone: PHONE });
    await requestCode(world);
    expect((await verify(world, { phone: PHONE, code: world.lastCode(PHONE) })).status).toBe(200);
  });

  it("refuses a blocked user even with the right code", async () => {
    const world = createTestWorld();
    const { companyId } = world.addCompany("A", "+998900000001");
    world.addUser({ companyId, role: "STAFF", phone: PHONE, status: "BLOCKED" });
    await requestCode(world);
    const response = await verify(world, { phone: PHONE, code: world.lastCode(PHONE) });
    expect(response.status).toBe(403);
    expect((await bodyOf(response)).error).toEqual({ code: "USER_BLOCKED" });
    expect(cookieFromResponse(response, "tms_session")).toBeNull();
  });

  it("activates a phone-invited pending user on first login", async () => {
    const world = createTestWorld();
    const { companyId } = world.addCompany("A", "+998900000001");
    const invited = world.addUser({ companyId, role: "DISPATCHER", phone: PHONE, status: "PENDING" });
    await requestCode(world);
    const response = await verify(world, { phone: PHONE, code: world.lastCode(PHONE) });
    expect(response.status).toBe(200);
    expect(world.users.get(invited.id)?.status).toBe("ACTIVE");
  });

  it("refuses an expired phone invite", async () => {
    const world = createTestWorld();
    const { companyId } = world.addCompany("A", "+998900000001");
    const invited = world.addUser({ companyId, role: "STAFF", phone: PHONE, status: "PENDING" });
    const stored = world.users.get(invited.id);
    if (stored === undefined) throw new Error("missing");
    stored.inviteExpiresAt = new Date(world.clock.value - 1000);
    await requestCode(world);
    const response = await verify(world, { phone: PHONE, code: world.lastCode(PHONE) });
    expect(response.status).toBe(403);
    expect((await bodyOf(response)).error).toEqual({ code: "INVITE_EXPIRED" });
  });
});

describe("verify-otp: codes and limits", () => {
  it("reports a wrong code with the attempts left, then locks after 5", async () => {
    const world = createTestWorld();
    world.addCompany("A", PHONE);
    await requestCode(world);
    const real = world.lastCode(PHONE);
    const wrong = real === "000000" ? "000001" : "000000";
    const first = await verify(world, { phone: PHONE, code: wrong });
    expect(first.status).toBe(400);
    expect((await bodyOf(first)).error).toEqual({ code: "OTP_INVALID", attemptsLeft: 4 });
    for (let attempt = 2; attempt <= 4; attempt += 1) await verify(world, { phone: PHONE, code: wrong });
    const locked = await verify(world, { phone: PHONE, code: wrong });
    expect(locked.status).toBe(429);
    expect((await bodyOf(locked)).error).toEqual({ code: "OTP_LOCKED" });
    const afterLock = await verify(world, { phone: PHONE, code: real });
    expect((await bodyOf(afterLock)).error).toEqual({ code: "OTP_EXPIRED" });
  });

  it("rejects an expired code", async () => {
    const world = createTestWorld();
    world.addCompany("A", PHONE);
    await requestCode(world);
    world.clock.value += 301_000;
    const response = await verify(world, { phone: PHONE, code: world.lastCode(PHONE) });
    expect((await bodyOf(response)).error).toEqual({ code: "OTP_EXPIRED" });
  });

  it("rejects malformed codes and unknown body keys", async () => {
    const world = createTestWorld();
    expect((await verify(world, { phone: PHONE, code: "12ab56" })).status).toBe(400);
    expect((await verify(world, { phone: PHONE, code: "123456", role: "SUPERADMIN" })).status).toBe(400);
  });

  it("limits one IP to 30 verify calls in 10 minutes", async () => {
    const world = createTestWorld();
    for (let index = 0; index < 30; index += 1) {
      expect((await verify(world, { phone: PHONE, code: "123456" }, "6.6.6.6")).status).toBe(400);
    }
    expect((await verify(world, { phone: PHONE, code: "123456" }, "6.6.6.6")).status).toBe(429);
  });
});

describe("verify-otp: signup and invites", () => {
  it("asks an unknown phone to sign up with a ticket cookie, and creates nothing", async () => {
    const world = createTestWorld();
    await requestCode(world);
    const response = await verify(world, { phone: PHONE, code: world.lastCode(PHONE) });
    expect(response.status).toBe(200);
    expect(await bodyOf(response)).toEqual({ status: "SIGNUP_REQUIRED" });
    expect(cookieFromResponse(response, "tms_signup")).not.toBeNull();
    expect(cookieFromResponse(response, "tms_session")).toBeNull();
    expect(world.users.size).toBe(0);
  });

  async function emailInvite(world: TestWorld, expiresInMs = 86_400_000) {
    const { companyId } = world.addCompany("A", "+998900000001");
    const token = newToken();
    const invited = await world.deps.users.createInvite({
      companyId,
      role: "ACCOUNTANT",
      fullName: "Invited Person",
      phone: null,
      email: "invitee@example.test",
      via: "EMAIL",
      tokenHash: hashToken(token),
      expiresAt: new Date(world.clock.value + expiresInMs),
      invitedById: "someone",
    });
    return { token, invited, companyId };
  }

  it("binds the verified phone when an email invite token is used", async () => {
    const world = createTestWorld();
    const { token, invited } = await emailInvite(world);
    await requestCode(world);
    const response = await verify(world, { phone: PHONE, code: world.lastCode(PHONE), inviteToken: token });
    expect(response.status).toBe(200);
    expect(await bodyOf(response)).toMatchObject({ status: "AUTHENTICATED", user: { id: invited.id, role: "ACCOUNTANT" } });
    expect(world.users.get(invited.id)).toMatchObject({ status: "ACTIVE", phone: PHONE, inviteTokenHash: null });
  });

  it("does not accept the same invite token twice", async () => {
    const world = createTestWorld();
    const { token } = await emailInvite(world);
    await requestCode(world);
    await verify(world, { phone: PHONE, code: world.lastCode(PHONE), inviteToken: token });
    await requestCode(world, "+998907777777", "3.3.3.3");
    const again = await verify(world, { phone: "+998907777777", code: world.lastCode("+998907777777"), inviteToken: token }, "3.3.3.3");
    expect(again.status).toBe(400);
    expect((await bodyOf(again)).error).toEqual({ code: "INVITE_INVALID" });
  });

  it("rejects an unknown invite token", async () => {
    const world = createTestWorld();
    await requestCode(world);
    const response = await verify(world, { phone: PHONE, code: world.lastCode(PHONE), inviteToken: newToken() });
    expect((await bodyOf(response)).error).toEqual({ code: "INVITE_INVALID" });
  });

  it("rejects an expired invite token", async () => {
    const world = createTestWorld();
    const { token } = await emailInvite(world, 1000);
    world.clock.value += 5000;
    await requestCode(world);
    const response = await verify(world, { phone: PHONE, code: world.lastCode(PHONE), inviteToken: token });
    expect(response.status).toBe(403);
    expect((await bodyOf(response)).error).toEqual({ code: "INVITE_EXPIRED" });
  });

  it("does not bind a phone that already belongs to another account", async () => {
    const world = createTestWorld();
    const { token, invited } = await emailInvite(world);
    world.addUser({ companyId: null, role: "SUPERADMIN", phone: PHONE });
    await requestCode(world);
    const response = await verify(world, { phone: PHONE, code: world.lastCode(PHONE), inviteToken: token });
    expect(response.status).toBe(409);
    expect((await bodyOf(response)).error).toEqual({ code: "PHONE_IN_USE" });
    expect(world.users.get(invited.id)?.status).toBe("PENDING");
  });
});

describe("logout and me", () => {
  it("destroys the session and clears the cookie", async () => {
    const world = createTestWorld();
    world.addCompany("A", PHONE);
    const cookie = await loginAs(world, PHONE, "1.1.1.1");
    const response = await handleLogout(jsonRequest("POST", "/api/auth/logout", { cookie, body: {} }), world.deps);
    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie().find((header) => header.startsWith("tms_session="))).toContain("Max-Age=0");
    const me = await handleMe(jsonRequest("GET", "/api/auth/me", { cookie }), world.deps);
    expect(me.status).toBe(401);
  });

  it("answers logout without a session and rejects a foreign origin", async () => {
    const world = createTestWorld();
    expect((await handleLogout(jsonRequest("POST", "/x", { body: {} }), world.deps)).status).toBe(200);
    const foreign = jsonRequest("POST", "/x", { body: {}, origin: "https://evil.example" });
    expect((await handleLogout(foreign, world.deps)).status).toBe(403);
  });

  it("answers me with 401 for anonymous callers", async () => {
    const world = createTestWorld();
    const response = await handleMe(jsonRequest("GET", "/api/auth/me"), world.deps);
    expect(response.status).toBe(401);
    expect(await bodyOf(response)).toEqual({ error: { code: "UNAUTHENTICATED" } });
  });

  it("returns the company and the role's grants", async () => {
    const world = createTestWorld();
    const { companyId } = world.addCompany("A", "+998900000001");
    const driver = world.addUser({ companyId, role: "DRIVER", phone: "+998900000002" });
    const response = await handleMe(jsonRequest("GET", "/api/auth/me", { cookie: await world.cookieFor(driver.id) }), world.deps);
    const body = await bodyOf(response);
    expect(body.company).toMatchObject({ id: companyId, name: "A" });
    expect(body.permissions).toMatchObject({ ORDERS: ["VIEW"] });
    expect((body.permissions as Record<string, unknown>).FINANCE).toBeUndefined();
  });

  it("returns no company and no grants for a company-less SUPERADMIN", async () => {
    const world = createTestWorld();
    const admin = world.addUser({ companyId: null, role: "SUPERADMIN", phone: "+998900000099" });
    const body = await bodyOf(
      await handleMe(jsonRequest("GET", "/api/auth/me", { cookie: await world.cookieFor(admin.id) }), world.deps),
    );
    expect(body.company).toBeNull();
    expect(body.permissions).toEqual({});
  });
});