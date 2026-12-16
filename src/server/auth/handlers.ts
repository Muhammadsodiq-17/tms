import { recordAudit } from "@/server/audit/log";
import { z } from "zod";
import { SIGNUP_COOKIE } from "@/lib/auth-paths";
import { ApiError, assertSameOrigin, getClientIp, handle, jsonResponse, phoneField, readJson } from "@/server/http";
import type { AppDeps, UserRecord } from "@/server/ports";
import { requireUser } from "./guards";
import { OTP_TTL_SECONDS, issueOtp, verifyOtp } from "./otp";
import { createSmsOtpSender } from "./otp-sender";
import { checkOtpRequest, checkOtpVerify, type RateLimitResult } from "./rate-limit";
import {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  SIGNUP_TICKET_TTL_SECONDS,
  buildClearedCookie,
  buildCookie,
  createSignupTicket,
  hashToken,
  readSessionToken,
} from "./session";

const requestOtpSchema = z.object({ phone: phoneField }).strict();

const verifyOtpSchema = z
  .object({
    phone: phoneField,
    code: z.string().regex(/^[0-9]{6}$/),
    inviteToken: z.string().min(20).max(200).optional(),
  })
  .strict();

function rateLimited(result: RateLimitResult): ApiError {
  return new ApiError(429, "RATE_LIMITED", { retryAfterSeconds: result.retryAfterSeconds });
}

export function publicUser(user: UserRecord): { id: string; role: string; fullName: string; locale: string } {
  return { id: user.id, role: user.role, fullName: user.fullName, locale: user.locale };
}

/** Creates a fresh session (new token, so no fixation) and the matching cookies. */
export async function startSession(
  deps: AppDeps,
  user: UserRecord,
  status: number,
  extra: Record<string, unknown> = {},
): Promise<Response> {
  const session = await deps.sessions.create(user.id);
  const response = jsonResponse({ status: "AUTHENTICATED", user: publicUser(user), ...extra }, status);
  response.headers.append(
    "set-cookie",
    buildCookie(SESSION_COOKIE, session.token, { maxAgeSeconds: SESSION_TTL_SECONDS, secure: deps.isProduction }),
  );
  response.headers.append("set-cookie", buildClearedCookie(SIGNUP_COOKIE, deps.isProduction));
  return response;
}

export function handleRequestOtp(request: Request, deps: AppDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const { phone } = await readJson(request, requestOtpSchema);
    const limit = await checkOtpRequest(deps.kv, { phone, ip: getClientIp(request) });
    if (!limit.allowed) throw rateLimited(limit);

    const code = await issueOtp(deps.kv, { phone, secret: deps.secret });
    const sender = deps.otp ?? createSmsOtpSender(deps.sms);
    const sent = await sender.send(phone, code);
    // The telegram channel never fails here: a 503 would show whether a chat exists.
    if (!sent.ok && sender.name === "sms") throw new ApiError(503, "SMS_UNAVAILABLE");
    // Same answer whether or not an account exists for this phone.
    const answer = { ok: true, expiresInSeconds: OTP_TTL_SECONDS };
    return jsonResponse(sender.botUrl === null ? answer : { ...answer, botUrl: sender.botUrl });
  });
}

function assertCanLogin(user: UserRecord, now: Date): void {
  if (user.status === "BLOCKED") throw new ApiError(403, "USER_BLOCKED");
  if (user.status === "PENDING" && user.inviteExpiresAt !== null && user.inviteExpiresAt <= now) {
    throw new ApiError(403, "INVITE_EXPIRED");
  }
}

async function loginWithInvite(deps: AppDeps, token: string, phone: string, now: Date): Promise<UserRecord> {
  const invited = await deps.users.findByInviteTokenHash(hashToken(token));
  if (invited === null || invited.status !== "PENDING" || invited.phone !== null) {
    throw new ApiError(400, "INVITE_INVALID");
  }
  assertCanLogin(invited, now);
  if ((await deps.users.findByPhone(phone)) !== null) throw new ApiError(409, "PHONE_IN_USE");
  return deps.users.completeLogin(invited.id, { phone, now });
}

async function startSignup(deps: AppDeps, phone: string): Promise<Response> {
  const ticket = await createSignupTicket(deps.kv, phone);
  const response = jsonResponse({ status: "SIGNUP_REQUIRED" });
  response.headers.append(
    "set-cookie",
    buildCookie(SIGNUP_COOKIE, ticket, { maxAgeSeconds: SIGNUP_TICKET_TTL_SECONDS, secure: deps.isProduction }),
  );
  return response;
}

export function handleVerifyOtp(request: Request, deps: AppDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ipLimit = await checkOtpVerify(deps.kv, { ip: getClientIp(request) });
    if (!ipLimit.allowed) throw rateLimited(ipLimit);

    const body = await readJson(request, verifyOtpSchema);
    const result = await verifyOtp(deps.kv, { phone: body.phone, code: body.code, secret: deps.secret });
    if (!result.ok) {
      if (result.reason === "NOT_FOUND") throw new ApiError(400, "OTP_EXPIRED");
      if (result.reason === "LOCKED") throw new ApiError(429, "OTP_LOCKED");
      throw new ApiError(400, "OTP_INVALID", { attemptsLeft: result.attemptsLeft });
    }

    const now = deps.now();
    if (body.inviteToken !== undefined) {
      const user = await loginWithInvite(deps, body.inviteToken, body.phone, now);
      await recordAudit(request, deps, { companyId: user.companyId, actorId: user.id, actorRole: user.role, action: "auth.login", entityType: "User", entityId: user.id });
      return startSession(deps, user, 200);
    }

    const existing = await deps.users.findByPhone(body.phone);
    if (existing === null) return startSignup(deps, body.phone);
    assertCanLogin(existing, now);
    const user = await deps.users.completeLogin(existing.id, { now });
    await recordAudit(request, deps, { companyId: user.companyId, actorId: user.id, actorRole: user.role, action: "auth.login", entityType: "User", entityId: user.id });
    return startSession(deps, user, 200);
  });
}

export function handleLogout(request: Request, deps: AppDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const token = readSessionToken(request);
    if (token !== null) await deps.sessions.destroy(token);
    const response = jsonResponse({ ok: true });
    response.headers.append("set-cookie", buildClearedCookie(SESSION_COOKIE, deps.isProduction));
    return response;
  });
}

export function handleMe(request: Request, deps: AppDeps): Promise<Response> {
  return handle(async () => {
    const user = await requireUser(request, deps);
    const company = user.companyId === null ? null : await deps.companies.findById(user.companyId);
    const permissions = user.companyId === null ? {} : await deps.engine.grantsFor(user.companyId, user.role);
    return jsonResponse({
      user: {
        id: user.id,
        role: user.role,
        fullName: user.fullName,
        phone: user.phone,
        email: user.email,
        locale: user.locale,
      },
      company: company === null ? null : { id: company.id, name: company.name, baseCurrency: company.baseCurrency },
      permissions,
    });
  });
}