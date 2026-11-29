import type { PermissionAction, PermissionArea, Role } from "@prisma/client";
import { ApiError } from "@/server/http";
import type { PermissionEngine } from "@/server/permissions/engine";
import type { UserRecord, UserRepo } from "@/server/ports";
import { readSessionToken, type SessionStore } from "./session";

export interface GuardDeps {
  readonly sessions: SessionStore;
  readonly users: UserRepo;
  readonly engine: PermissionEngine;
}

export interface CompanyContext {
  readonly user: UserRecord;
  readonly companyId: string;
}

export interface AuthContext {
  readonly userId: string;
  readonly role: Role;
  readonly companyId: string;
}

/** 401 without a valid session; the user row is reloaded every time, so a blocked user loses access at once. */
export async function requireUser(request: Request, deps: Pick<GuardDeps, "sessions" | "users">): Promise<UserRecord> {
  const token = readSessionToken(request);
  if (token === null) throw new ApiError(401, "UNAUTHENTICATED");
  const session = await deps.sessions.read(token);
  if (session === null) throw new ApiError(401, "UNAUTHENTICATED");
  const user = await deps.users.findById(session.userId);
  if (user === null || user.status === "PENDING") throw new ApiError(401, "UNAUTHENTICATED");
  if (user.status === "BLOCKED") {
    await deps.sessions.destroy(token);
    throw new ApiError(403, "USER_BLOCKED");
  }
  return user;
}

/** The company always comes from the user row behind the session, never from the request. */
export async function requireCompany(
  request: Request,
  deps: Pick<GuardDeps, "sessions" | "users">,
): Promise<CompanyContext> {
  const user = await requireUser(request, deps);
  if (user.companyId === null) throw new ApiError(403, "NO_COMPANY");
  return { user, companyId: user.companyId };
}

/** Usage: `const ctx = await requirePermission("USERS", "EDIT")(request, deps);` */
export function requirePermission(
  area: PermissionArea,
  action: PermissionAction,
): (request: Request, deps: GuardDeps) => Promise<AuthContext> {
  return async (request, deps) => {
    const { user, companyId } = await requireCompany(request, deps);
    if (!(await deps.engine.can(companyId, user.role, area, action))) throw new ApiError(403, "FORBIDDEN");
    return { userId: user.id, role: user.role, companyId };
  };
}

/** Only the company OWNER, regardless of the matrix (used for editing the matrix itself). */
export async function requireOwner(request: Request, deps: Pick<GuardDeps, "sessions" | "users">): Promise<AuthContext> {
  const { user, companyId } = await requireCompany(request, deps);
  if (user.role !== "OWNER") throw new ApiError(403, "FORBIDDEN");
  return { userId: user.id, role: user.role, companyId };
}