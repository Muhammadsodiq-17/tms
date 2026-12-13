import { z } from "zod";
import { SIGNUP_COOKIE } from "@/lib/auth-paths";
import { LOCALES } from "@/lib/i18n/locales";
import { requireOwner, requirePermission } from "@/server/auth/guards";
import { startSession } from "@/server/auth/handlers";
import { consumeRateLimit, type RateLimitPolicy } from "@/server/auth/rate-limit";
import { consumeSignupTicket, hashToken, newToken, readCookie } from "@/server/auth/session";
import {
  ApiError,
  assertSameOrigin,
  getRequestMeta,
  handle,
  jsonResponse,
  phoneField,
  readJson,
  zEnum,
} from "@/server/http";
import type { AppDeps, UserRecord } from "@/server/ports";
import { requireWritable } from "@/server/plans/writable";

export const INVITABLE_ROLES = ["MANAGER", "DISPATCHER", "ACCOUNTANT", "STAFF", "DRIVER"] as const;
export const INVITE_TTL_DAYS = 7;
export const INVITE_POLICY: RateLimitPolicy = { limit: 30, windowSeconds: 3600 };

const DAY_MS = 24 * 60 * 60 * 1000;

// No role and no companyId in the body: a public signup is always the OWNER of its own new company.
const createCompanySchema = z
  .object({
    companyName: z.string().trim().min(2).max(120),
    fullName: z.string().trim().min(2).max(120),
    locale: zEnum(LOCALES).optional(),
  })
  .strict();

const emailField = z.string().trim().toLowerCase().max(254).pipe(z.email());

const inviteSchema = z
  .object({
    role: zEnum(INVITABLE_ROLES),
    fullName: z.string().trim().min(2).max(120),
    phone: phoneField.optional(),
    email: emailField.optional(),
  })
  .strict()
  .refine((value) => (value.phone === undefined) !== (value.email === undefined), {
    message: "PHONE_OR_EMAIL_REQUIRED",
  });

function userView(user: UserRecord): {
  id: string;
  role: string;
  status: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  inviteExpiresAt: string | null;
} {
  return {
    id: user.id,
    role: user.role,
    status: user.status,
    fullName: user.fullName,
    phone: user.phone,
    email: user.email,
    inviteExpiresAt: user.inviteExpiresAt === null ? null : user.inviteExpiresAt.toISOString(),
  };
}

export function handleCreateCompany(request: Request, deps: AppDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    // Validate first so a typo in the form does not burn the single-use ticket.
    const body = await readJson(request, createCompanySchema);

    const ticket = readCookie(request, SIGNUP_COOKIE);
    const phone = ticket === null ? null : await consumeSignupTicket(deps.kv, ticket);
    if (phone === null) throw new ApiError(400, "SIGNUP_TICKET_INVALID");

    const created = await deps.companies.createWithOwner({
      companyName: body.companyName,
      fullName: body.fullName,
      phone,
      locale: body.locale ?? "uz",
      now: deps.now(),
    });
    await deps.audit.write({
      companyId: created.company.id,
      actorId: created.user.id,
      actorRole: "OWNER",
      action: "company.create",
      entityType: "Company",
      entityId: created.company.id,
      ...getRequestMeta(request),
    });
    return startSession(deps, created.user, 201, { company: created.company });
  });
}

export function handleListUsers(request: Request, deps: AppDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("USERS", "VIEW")(request, deps);
    const users = await deps.users.listByCompany(ctx.companyId);
    return jsonResponse({ users: users.map(userView) });
  });
}

export function handleInviteUser(request: Request, deps: AppDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requireOwner(request, deps);
    await requireWritable(request, deps, ctx);
    const body = await readJson(request, inviteSchema);

    const limit = await consumeRateLimit(deps.kv, `rl:invite:company:${ctx.companyId}`, INVITE_POLICY);
    if (!limit.allowed) throw new ApiError(429, "RATE_LIMITED", { retryAfterSeconds: limit.retryAfterSeconds });

    const phone = body.phone ?? null;
    const email = body.email ?? null;
    const via = phone === null ? "EMAIL" : "PHONE";

    const existing =
      phone !== null ? await deps.users.findByPhone(phone) : email !== null ? await deps.users.findByEmail(email) : null;
    // Only a still-pending invitation of the SAME company can be re-sent; anything else is a conflict.
    if (existing !== null && !(existing.companyId === ctx.companyId && existing.status === "PENDING")) {
      throw new ApiError(409, phone === null ? "EMAIL_IN_USE" : "PHONE_IN_USE");
    }

    const expiresAt = new Date(deps.now().getTime() + INVITE_TTL_DAYS * DAY_MS);
    const token = email === null ? null : newToken();
    const tokenHash = token === null ? null : hashToken(token);

    const fields = { role: body.role, fullName: body.fullName, tokenHash, expiresAt, invitedById: ctx.userId };
    const user =
      existing === null
        ? await deps.users.createInvite({ companyId: ctx.companyId, phone, email, via, ...fields })
        : await deps.users.refreshInvite(ctx.companyId, existing.id, fields);

    await deps.audit.write({
      companyId: ctx.companyId,
      actorId: ctx.userId,
      actorRole: ctx.role,
      action: existing === null ? "user.invite" : "user.invite.refresh",
      entityType: "User",
      entityId: user.id,
      after: { role: body.role, via },
      ...getRequestMeta(request),
    });

    let emailSent: boolean | null = null;
    if (token !== null && email !== null) {
      emailSent = false;
      try {
        const owner = await deps.users.findById(ctx.userId);
        const company = await deps.companies.findById(ctx.companyId);
        const result = await deps.email.send({
          to: email,
          template: "STAFF_INVITE",
          locale: owner?.locale ?? "uz",
          params: {
            inviteUrl: `${deps.appUrl}/login?invite=${token}`,
            companyName: company?.name ?? "",
            role: body.role,
          },
        });
        emailSent = result.ok;
      } catch {
        emailSent = false;
      }
    }

    return jsonResponse({ user: userView(user), emailSent }, existing === null ? 201 : 200);
  });
}