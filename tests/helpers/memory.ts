import type { Role, UserStatus } from "@prisma/client";
import { SESSION_COOKIE } from "@/lib/auth-paths";
import { buildDefaultPermissionRows } from "@/lib/defaults";
import { createSessionStore } from "@/server/auth/session";
import type { EmailMessage } from "@/server/email/provider";
import { ApiError } from "@/server/http";
import { createMemoryKv } from "@/server/kv";
import { createPermissionEngine } from "@/server/permissions/engine";
import type { AppDeps, AuditEntry, PermissionCell, UserRecord } from "@/server/ports";

export const APP_URL = "http://localhost:3000";
export const TEST_SECRET = "test-secret-for-hmac-0123456789-abcdef";

export type StoredUser = UserRecord & { inviteTokenHash: string | null };

export interface TestWorld {
  readonly deps: AppDeps;
  readonly clock: { value: number };
  readonly users: Map<string, StoredUser>;
  readonly permissionCells: Map<string, PermissionCell[]>;
  readonly auditLog: AuditEntry[];
  readonly smsOutbox: Array<{ phone: string; code: string }>;
  readonly smsState: { fail: boolean };
  readonly emailOutbox: EmailMessage[];
  readonly provisioned: Array<{ companyId: string; ownerId: string; name: string }>;
  addCompany(name: string, ownerPhone: string): { companyId: string; ownerId: string };
  addUser(input: {
    companyId: string | null;
    role: Role;
    phone: string | null;
    email?: string | null;
    status?: UserStatus;
    fullName?: string;
  }): UserRecord;
  cookieFor(userId: string): Promise<string>;
  lastCode(phone: string): string;
}

function toRecord(user: StoredUser): UserRecord {
  return {
    id: user.id,
    companyId: user.companyId,
    role: user.role,
    status: user.status,
    fullName: user.fullName,
    phone: user.phone,
    email: user.email,
    locale: user.locale,
    inviteExpiresAt: user.inviteExpiresAt,
  };
}

export function createTestWorld(): TestWorld {
  const clock = { value: Date.UTC(2026, 10, 25, 12, 0, 0) };
  const now = (): Date => new Date(clock.value);
  const kv = createMemoryKv(() => clock.value);
  const users = new Map<string, StoredUser>();
  const companyNames = new Map<string, string>();
  const permissionCells = new Map<string, PermissionCell[]>();
  const auditLog: AuditEntry[] = [];
  const smsOutbox: Array<{ phone: string; code: string }> = [];
  const smsState = { fail: false };
  const emailOutbox: EmailMessage[] = [];
  const provisioned: Array<{ companyId: string; ownerId: string; name: string }> = [];
  let counter = 0;
  const nextId = (prefix: string): string => {
    counter += 1;
    return `${prefix}_${counter}`;
  };

  const requireUser = (id: string): StoredUser => {
    const user = users.get(id);
    if (user === undefined) throw new ApiError(404, "NOT_FOUND");
    return user;
  };
  const findWhere = (predicate: (user: StoredUser) => boolean): UserRecord | null => {
    for (const user of users.values()) if (predicate(user)) return toRecord(user);
    return null;
  };

  const userRepo: AppDeps["users"] = {
    async findById(id) {
      const user = users.get(id);
      return user === undefined ? null : toRecord(user);
    },
    async findByPhone(phone) {
      return findWhere((user) => user.phone === phone);
    },
    async findByEmail(email) {
      return findWhere((user) => user.email === email);
    },
    async findByInviteTokenHash(tokenHash) {
      return findWhere((user) => user.inviteTokenHash === tokenHash);
    },
    async listByCompany(companyId) {
      return [...users.values()].filter((user) => user.companyId === companyId).map(toRecord);
    },
    async createInvite(input) {
      for (const user of users.values()) {
        if (input.phone !== null && user.phone === input.phone) throw new ApiError(409, "PHONE_IN_USE");
        if (input.email !== null && user.email === input.email) throw new ApiError(409, "EMAIL_IN_USE");
      }
      const stored: StoredUser = {
        id: nextId("user"),
        companyId: input.companyId,
        role: input.role,
        status: "PENDING",
        fullName: input.fullName,
        phone: input.phone,
        email: input.email,
        locale: "uz",
        inviteExpiresAt: input.expiresAt,
        inviteTokenHash: input.tokenHash,
      };
      users.set(stored.id, stored);
      return toRecord(stored);
    },
    async refreshInvite(companyId, userId, input) {
      const user = users.get(userId);
      if (user === undefined || user.companyId !== companyId || user.status !== "PENDING") {
        throw new ApiError(409, "INVITE_NOT_REFRESHABLE");
      }
      user.role = input.role;
      user.fullName = input.fullName;
      user.inviteTokenHash = input.tokenHash;
      user.inviteExpiresAt = input.expiresAt;
      return toRecord(user);
    },
    async completeLogin(userId, options) {
      const user = requireUser(userId);
      if (user.status === "BLOCKED") throw new ApiError(403, "USER_BLOCKED");
      user.status = "ACTIVE";
      user.inviteTokenHash = null;
      user.inviteExpiresAt = null;
      if (options.phone !== undefined) user.phone = options.phone;
      return toRecord(user);
    },
    async setLocale(userId, locale) {
      requireUser(userId).locale = locale;
    },
  };

  const permissionRepo: AppDeps["permissions"] = {
    async listByCompany(companyId) {
      return (permissionCells.get(companyId) ?? []).map((cell) => ({ ...cell }));
    },
    async applyChanges(companyId, changes, audit) {
      const cells = permissionCells.get(companyId) ?? [];
      for (const change of changes) {
        const cell = cells.find((c) => c.role === change.role && c.area === change.area && c.action === change.action);
        if (cell === undefined) cells.push({ ...change });
        else cell.allowed = change.allowed;
      }
      permissionCells.set(companyId, cells);
      auditLog.push(audit);
    },
  };

  const companyRepo: AppDeps["companies"] = {
    async createWithOwner(input) {
      for (const user of users.values()) if (user.phone === input.phone) throw new ApiError(409, "PHONE_IN_USE");
      const companyId = nextId("company");
      const ownerId = nextId("user");
      companyNames.set(companyId, input.companyName);
      permissionCells.set(
        companyId,
        buildDefaultPermissionRows(companyId).map(({ role, area, action, allowed }) => ({ role, area, action, allowed })),
      );
      const stored: StoredUser = {
        id: ownerId,
        companyId,
        role: "OWNER",
        status: "ACTIVE",
        fullName: input.fullName,
        phone: input.phone,
        email: null,
        locale: input.locale,
        inviteExpiresAt: null,
        inviteTokenHash: null,
      };
      users.set(ownerId, stored);
      provisioned.push({ companyId, ownerId, name: input.companyName });
      return { company: { id: companyId, name: input.companyName }, user: toRecord(stored) };
    },
    async findById(companyId) {
      const name = companyNames.get(companyId);
      return name === undefined ? null : { id: companyId, name, baseCurrency: "UZS" };
    },
  };

  const sessions = createSessionStore({ kv, now });
  const deps: AppDeps = {
    kv,
    users: userRepo,
    companies: companyRepo,
    permissions: permissionRepo,
    audit: {
      async write(entry) {
        auditLog.push(entry);
      },
    },
    sessions,
    engine: createPermissionEngine({ kv, repo: permissionRepo }),
    sms: {
      name: "stub",
      async sendOtp(phone, code) {
        if (smsState.fail) return { ok: false, reason: "TEST_FAILURE" };
        smsOutbox.push({ phone, code });
        return { ok: true };
      },
    },
    email: {
      name: "stub",
      async send(message) {
        emailOutbox.push(message);
        return { ok: true };
      },
    },
    secret: TEST_SECRET,
    appUrl: APP_URL,
    isProduction: false,
    now,
  };

  return {
    deps,
    clock,
    users,
    permissionCells,
    auditLog,
    smsOutbox,
    smsState,
    emailOutbox,
    provisioned,
    addCompany(name, ownerPhone) {
      const companyId = nextId("company");
      companyNames.set(companyId, name);
      permissionCells.set(
        companyId,
        buildDefaultPermissionRows(companyId).map(({ role, area, action, allowed }) => ({ role, area, action, allowed })),
      );
      const owner = this.addUser({ companyId, role: "OWNER", phone: ownerPhone, fullName: `${name} owner` });
      return { companyId, ownerId: owner.id };
    },
    addUser(input) {
      const stored: StoredUser = {
        id: nextId("user"),
        companyId: input.companyId,
        role: input.role,
        status: input.status ?? "ACTIVE",
        fullName: input.fullName ?? `${input.role} user`,
        phone: input.phone,
        email: input.email ?? null,
        locale: "uz",
        inviteExpiresAt: null,
        inviteTokenHash: null,
      };
      users.set(stored.id, stored);
      return toRecord(stored);
    },
    async cookieFor(userId) {
      const { token } = await sessions.create(userId);
      return `${SESSION_COOKIE}=${token}`;
    },
    lastCode(phone) {
      const sent = [...smsOutbox].reverse().find((entry) => entry.phone === phone);
      if (sent === undefined) throw new Error(`no SMS sent to ${phone}`);
      return sent.code;
    },
  };
}

export interface RequestOptions {
  body?: unknown;
  cookie?: string;
  ip?: string;
  origin?: string | null;
  contentType?: string;
}

export function jsonRequest(method: string, path: string, options: RequestOptions = {}): Request {
  const headers = new Headers();
  if (options.body !== undefined) headers.set("content-type", options.contentType ?? "application/json");
  if (options.cookie !== undefined) headers.set("cookie", options.cookie);
  if (options.ip !== undefined) headers.set("x-forwarded-for", options.ip);
  if (method !== "GET" && options.origin !== null) headers.set("origin", options.origin ?? APP_URL);
  return new Request(`${APP_URL}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

export async function bodyOf(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

export function cookieFromResponse(response: Response, name: string): string | null {
  for (const header of response.headers.getSetCookie()) {
    if (header.startsWith(`${name}=`)) {
      const pair = header.split(";")[0] ?? "";
      return pair.slice(name.length + 1) === "" ? null : pair;
    }
  }
  return null;
}