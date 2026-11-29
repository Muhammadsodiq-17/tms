import { describe, expect, it } from "vitest";
import { handleRequestOtp, handleVerifyOtp } from "@/server/auth/handlers";
import { TENANT_ROLES, isDefaultAllowed } from "@/server/permissions/defaults";
import {
  bodyOf,
  cookieFromResponse,
  createTestWorld,
  jsonRequest,
  type TestWorld,
} from "../../../tests/helpers/memory";
import { INVITE_POLICY, handleCreateCompany, handleInviteUser, handleListUsers } from "./handlers";

async function signupTicket(world: TestWorld, phone: string, ip = "1.1.1.1"): Promise<string> {
  await handleRequestOtp(jsonRequest("POST", "/api/auth/request-otp", { body: { phone }, ip }), world.deps);
  const response = await handleVerifyOtp(
    jsonRequest("POST", "/api/auth/verify-otp", { body: { phone, code: world.lastCode(phone) }, ip }),
    world.deps,
  );
  const cookie = cookieFromResponse(response, "tms_signup");
  if (cookie === null) throw new Error("no signup ticket");
  return cookie;
}

function createCompany(world: TestWorld, cookie: string | undefined, body: unknown): Promise<Response> {
  return handleCreateCompany(jsonRequest("POST", "/api/company", { body, cookie }), world.deps);
}

function invite(world: TestWorld, cookie: string | undefined, body: unknown): Promise<Response> {
  return handleInviteUser(jsonRequest("POST", "/api/company/users", { body, cookie }), world.deps);
}

function list(world: TestWorld, cookie: string | undefined): Promise<Response> {
  return handleListUsers(jsonRequest("GET", "/api/company/users", { cookie }), world.deps);
}

const COMPANY = { companyName: "Namuna Yuk", fullName: "Ali Valiyev" };

describe("POST /api/company (signup)", () => {
  it("makes the verified phone the OWNER of a new company and logs it in", async () => {
    const world = createTestWorld();
    const ticket = await signupTicket(world, "+998901234567");
    const response = await createCompany(world, ticket, COMPANY);
    expect(response.status).toBe(201);
    const body = await bodyOf(response);
    expect(body).toMatchObject({ status: "AUTHENTICATED", user: { role: "OWNER", fullName: "Ali Valiyev" }, company: { name: "Namuna Yuk" } });
    expect(cookieFromResponse(response, "tms_session")).not.toBeNull();
    expect(response.headers.getSetCookie().some((header) => header.startsWith("tms_signup=; "))).toBe(true);

    expect(world.provisioned).toHaveLength(1);
    const stored = [...world.users.values()][0];
    expect(stored).toMatchObject({ role: "OWNER", status: "ACTIVE", phone: "+998901234567" });
    expect(world.auditLog.map((entry) => entry.action)).toEqual(["company.create"]);
  });

  it("gives the new session access to the new company only", async () => {
    const world = createTestWorld();
    const other = world.addCompany("Other", "+998900000009");
    const response = await createCompany(world, await signupTicket(world, "+998901234567"), COMPANY);
    const cookie = cookieFromResponse(response, "tms_session") ?? "";
    const users = (await bodyOf(await list(world, cookie))).users as Array<{ id: string }>;
    expect(users).toHaveLength(1);
    expect(users.some((user) => user.id === other.ownerId)).toBe(false);
  });

  it("requires a valid ticket: none, junk, or already used", async () => {
    const world = createTestWorld();
    expect((await bodyOf(await createCompany(world, undefined, COMPANY))).error).toEqual({ code: "SIGNUP_TICKET_INVALID" });
    expect((await createCompany(world, "tms_signup=junk", COMPANY)).status).toBe(400);

    const ticket = await signupTicket(world, "+998901234567");
    expect((await createCompany(world, ticket, COMPANY)).status).toBe(201);
    expect((await createCompany(world, ticket, COMPANY)).status).toBe(400);
    expect(world.provisioned).toHaveLength(1);
  });

  it("keeps the ticket when the form data is invalid", async () => {
    const world = createTestWorld();
    const ticket = await signupTicket(world, "+998901234567");
    expect((await createCompany(world, ticket, { companyName: "x", fullName: "y" })).status).toBe(400);
    expect((await createCompany(world, ticket, COMPANY)).status).toBe(201);
  });

  it.each([{ role: "SUPERADMIN" }, { role: "MANAGER" }, { role: "OWNER" }, { companyId: "company_other" }, { status: "ACTIVE" }])(
    "can never choose a role or company: %j",
    async (extra) => {
      const world = createTestWorld();
      const ticket = await signupTicket(world, "+998901234567");
      const response = await createCompany(world, ticket, { ...COMPANY, ...extra });
      expect(response.status).toBe(400);
      expect(world.users.size).toBe(0);
      expect(world.provisioned).toHaveLength(0);
    },
  );

  it("only ever creates OWNER users", async () => {
    const world = createTestWorld();
    for (const phone of ["+998901111111", "+998902222222"]) {
      await createCompany(world, await signupTicket(world, phone, phone), COMPANY);
    }
    expect([...world.users.values()].map((user) => user.role)).toEqual(["OWNER", "OWNER"]);
  });

  it("reports a phone that was taken after verification", async () => {
    const world = createTestWorld();
    const ticket = await signupTicket(world, "+998901234567");
    world.addUser({ companyId: null, role: "SUPERADMIN", phone: "+998901234567" });
    const response = await createCompany(world, ticket, COMPANY);
    expect(response.status).toBe(409);
    expect((await bodyOf(response)).error).toEqual({ code: "PHONE_IN_USE" });
  });

  it("rejects a foreign origin", async () => {
    const world = createTestWorld();
    const ticket = await signupTicket(world, "+998901234567");
    const request = jsonRequest("POST", "/api/company", { body: COMPANY, cookie: ticket, origin: "https://evil.example" });
    expect((await handleCreateCompany(request, world.deps)).status).toBe(403);
  });
});

describe("GET /api/company/users", () => {
  it("follows the permission matrix for every role", async () => {
    const world = createTestWorld();
    const { companyId } = world.addCompany("A", "+998900000001");
    let index = 10;
    for (const role of TENANT_ROLES) {
      index += 1;
      const user = world.addUser({ companyId, role, phone: `+9989000000${index}` });
      const status = (await list(world, await world.cookieFor(user.id))).status;
      expect(status, role).toBe(isDefaultAllowed(role, "USERS", "VIEW") ? 200 : 403);
    }
    expect((await list(world, undefined)).status).toBe(401);
  });

  it("lists only the caller's company (company A cannot read company B)", async () => {
    const world = createTestWorld();
    const a = world.addCompany("A", "+998900000001");
    const b = world.addCompany("B", "+998900000002");
    const staffB = world.addUser({ companyId: b.companyId, role: "STAFF", phone: "+998900000003", fullName: "B staff" });
    const body = await bodyOf(await list(world, await world.cookieFor(a.ownerId)));
    const ids = (body.users as Array<{ id: string }>).map((user) => user.id);
    expect(ids).toEqual([a.ownerId]);
    expect(ids).not.toContain(b.ownerId);
    expect(ids).not.toContain(staffB.id);
  });

  it("never exposes secrets", async () => {
    const world = createTestWorld();
    const a = world.addCompany("A", "+998900000001");
    const text = JSON.stringify(await bodyOf(await list(world, await world.cookieFor(a.ownerId))));
    expect(text).not.toMatch(/hash|password|token/i);
  });
});

describe("POST /api/company/users (invite)", () => {
  it("lets the OWNER invite by phone, and the invited user logs in by OTP", async () => {
    const world = createTestWorld();
    const { companyId, ownerId } = world.addCompany("A", "+998900000001");
    const response = await invite(world, await world.cookieFor(ownerId), {
      role: "DISPATCHER",
      fullName: "New Dispatcher",
      phone: "+998 90 222 33 44",
    });
    expect(response.status).toBe(201);
    const body = await bodyOf(response);
    expect(body.emailSent).toBeNull();
    const created = body.user as { id: string; status: string; role: string; phone: string };
    expect(created).toMatchObject({ status: "PENDING", role: "DISPATCHER", phone: "+998902223344" });
    expect(world.users.get(created.id)?.companyId).toBe(companyId);
    expect(world.auditLog.map((entry) => entry.action)).toEqual(["user.invite"]);

    const phone = "+998902223344";
    await handleRequestOtp(jsonRequest("POST", "/x", { body: { phone }, ip: "4.4.4.4" }), world.deps);
    const login = await handleVerifyOtp(
      jsonRequest("POST", "/x", { body: { phone, code: world.lastCode(phone) }, ip: "4.4.4.4" }),
      world.deps,
    );
    expect(login.status).toBe(200);
    expect(await bodyOf(login)).toMatchObject({ status: "AUTHENTICATED", user: { id: created.id, role: "DISPATCHER" } });
    expect(world.users.get(created.id)).toMatchObject({ status: "ACTIVE", companyId });
  });

  it("sends an email invitation link and the invited person finishes with a phone OTP", async () => {
    const world = createTestWorld();
    const { companyId, ownerId } = world.addCompany("A", "+998900000001");
    const response = await invite(world, await world.cookieFor(ownerId), {
      role: "ACCOUNTANT",
      fullName: "Mail Person",
      email: "Mail.Person@Example.test",
    });
    expect(response.status).toBe(201);
    const text = JSON.stringify(await bodyOf(response));
    expect(text).toContain('"emailSent":true');
    expect(text).toContain("mail.person@example.test");

    expect(world.emailOutbox).toHaveLength(1);
    const message = world.emailOutbox[0];
    expect(message).toMatchObject({ to: "mail.person@example.test", template: "STAFF_INVITE", locale: "uz" });
    const url = new URL(message?.params.inviteUrl ?? "");
    expect(url.pathname).toBe("/login");
    const token = url.searchParams.get("invite") ?? "";
    expect(token).toHaveLength(43);
    expect(text).not.toContain(token);
    expect(message?.params.companyName).toBe("A");

    const phone = "+998903334455";
    await handleRequestOtp(jsonRequest("POST", "/x", { body: { phone }, ip: "5.5.5.5" }), world.deps);
    const login = await handleVerifyOtp(
      jsonRequest("POST", "/x", { body: { phone, code: world.lastCode(phone), inviteToken: token }, ip: "5.5.5.5" }),
      world.deps,
    );
    expect(login.status).toBe(200);
    expect(await bodyOf(login)).toMatchObject({ user: { role: "ACCOUNTANT" } });
    const activated = [...world.users.values()].find((user) => user.email === "mail.person@example.test");
    expect(activated).toMatchObject({ status: "ACTIVE", phone, companyId });
  });

  it("reports a failing email provider without losing the invitation", async () => {
    const world = createTestWorld();
    const { ownerId } = world.addCompany("A", "+998900000001");
    const failing = { ...world.deps, email: { name: "stub" as const, async send() { return { ok: false as const, reason: "down" }; } } };
    const response = await handleInviteUser(
      jsonRequest("POST", "/x", {
        body: { role: "STAFF", fullName: "Mail Person", email: "p@example.test" },
        cookie: await world.cookieFor(ownerId),
      }),
      failing,
    );
    expect(response.status).toBe(201);
    expect((await bodyOf(response)).emailSent).toBe(false);
    expect([...world.users.values()].some((user) => user.email === "p@example.test")).toBe(true);
  });

  it("is OWNER only: every other role gets 403, even with USERS rights granted", async () => {
    const world = createTestWorld();
    const { companyId } = world.addCompany("A", "+998900000001");
    for (const cell of world.permissionCells.get(companyId) ?? []) cell.allowed = true;
    let index = 10;
    for (const role of TENANT_ROLES.filter((candidate) => candidate !== "OWNER")) {
      index += 1;
      const user = world.addUser({ companyId, role, phone: `+9989000000${index}` });
      const response = await invite(world, await world.cookieFor(user.id), { role: "STAFF", fullName: "Someone", phone: "+998905550001" });
      expect(response.status, role).toBe(403);
    }
    expect((await invite(world, undefined, { role: "STAFF", fullName: "Someone", phone: "+998905550001" })).status).toBe(401);
    expect([...world.users.values()].some((user) => user.phone === "+998905550001")).toBe(false);
  });

  it.each([
    { role: "OWNER", fullName: "Boss", phone: "+998905550002" },
    { role: "SUPERADMIN", fullName: "Boss", phone: "+998905550002" },
    { role: "STAFF", fullName: "Both", phone: "+998905550002", email: "a@example.test" },
    { role: "STAFF", fullName: "Neither" },
    { role: "STAFF", fullName: "Bad phone", phone: "12345" },
    { role: "STAFF", fullName: "Bad mail", email: "not-an-email" },
    { role: "STAFF", fullName: "Other company", phone: "+998905550002", companyId: "company_other" },
    { role: "STAFF", fullName: "x", phone: "+998905550002" },
  ])("rejects the invalid invitation %j", async (body) => {
    const world = createTestWorld();
    const { ownerId } = world.addCompany("A", "+998900000001");
    const response = await invite(world, await world.cookieFor(ownerId), body);
    expect(response.status).toBe(400);
    expect(world.users.size).toBe(1);
  });

  it("re-sends a pending invitation of the same company instead of duplicating it", async () => {
    const world = createTestWorld();
    const { ownerId } = world.addCompany("A", "+998900000001");
    const cookie = await world.cookieFor(ownerId);
    const first = await invite(world, cookie, { role: "STAFF", fullName: "First Name", phone: "+998905550003" });
    const second = await invite(world, cookie, { role: "MANAGER", fullName: "Second Name", phone: "+998905550003" });
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect((await bodyOf(second)).user).toMatchObject({ role: "MANAGER", fullName: "Second Name" });
    expect(world.users.size).toBe(2);
    expect(world.auditLog.map((entry) => entry.action)).toEqual(["user.invite", "user.invite.refresh"]);
  });

  it("refuses a phone or email that belongs to an active account", async () => {
    const world = createTestWorld();
    const { companyId, ownerId } = world.addCompany("A", "+998900000001");
    world.addUser({ companyId, role: "STAFF", phone: "+998905550004", email: "taken@example.test" });
    const cookie = await world.cookieFor(ownerId);
    expect((await bodyOf(await invite(world, cookie, { role: "STAFF", fullName: "Dup Phone", phone: "+998905550004" }))).error).toEqual({
      code: "PHONE_IN_USE",
    });
    expect((await bodyOf(await invite(world, cookie, { role: "STAFF", fullName: "Dup Mail", email: "taken@example.test" }))).error).toEqual({
      code: "EMAIL_IN_USE",
    });
  });

  it("cannot take over another company's pending invitation (company A cannot write company B)", async () => {
    const world = createTestWorld();
    const a = world.addCompany("A", "+998900000001");
    const b = world.addCompany("B", "+998900000002");
    const pendingB = world.addUser({ companyId: b.companyId, role: "STAFF", phone: "+998905550005", status: "PENDING", fullName: "B invite" });

    const response = await invite(world, await world.cookieFor(a.ownerId), { role: "MANAGER", fullName: "Hijack", phone: "+998905550005" });
    expect(response.status).toBe(409);
    expect(world.users.get(pendingB.id)).toMatchObject({ companyId: b.companyId, role: "STAFF", fullName: "B invite", status: "PENDING" });
  });

  it("creates invitations in the session company even if another is asked for", async () => {
    const world = createTestWorld();
    const a = world.addCompany("A", "+998900000001");
    const b = world.addCompany("B", "+998900000002");
    const response = await invite(world, await world.cookieFor(a.ownerId), {
      role: "STAFF",
      fullName: "Staff Person",
      phone: "+998905550006",
      companyId: b.companyId,
    });
    expect(response.status).toBe(400);
    const ok = await invite(world, await world.cookieFor(a.ownerId), { role: "STAFF", fullName: "Staff Person", phone: "+998905550006" });
    const id = ((await bodyOf(ok)).user as { id: string }).id;
    expect(world.users.get(id)?.companyId).toBe(a.companyId);
  });

  it("limits invitations per company per hour", async () => {
    const world = createTestWorld();
    const { ownerId } = world.addCompany("A", "+998900000001");
    const cookie = await world.cookieFor(ownerId);
    for (let index = 0; index < INVITE_POLICY.limit; index += 1) {
      const phone = `+99890200${String(index).padStart(4, "0")}`;
      expect((await invite(world, cookie, { role: "STAFF", fullName: "Staff Person", phone })).status).toBe(201);
    }
    const denied = await invite(world, cookie, { role: "STAFF", fullName: "Staff Person", phone: "+998909999999" });
    expect(denied.status).toBe(429);
    expect(Number(denied.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("rejects a foreign origin", async () => {
    const world = createTestWorld();
    const { ownerId } = world.addCompany("A", "+998900000001");
    const request = jsonRequest("POST", "/x", {
      body: { role: "STAFF", fullName: "Staff Person", phone: "+998905550007" },
      cookie: await world.cookieFor(ownerId),
      origin: "https://evil.example",
    });
    expect((await handleInviteUser(request, world.deps)).status).toBe(403);
  });
});