import { z } from "zod";
import { requireOwner, requirePermission, type AuthContext } from "@/server/auth/guards";
import { hashToken, newToken } from "@/server/auth/session";
import { ApiError, assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import type { GpsDeps, KeyRecord, NewKey } from "./ports";
import { requireWritable } from "@/server/plans/writable";

export const API_KEY_PATTERN = /^gps_[A-Za-z0-9_-]{43}$/;

const actionSchema = z.object({ action: z.enum(["create", "rotate", "revoke"]) });

export function generateApiKey(): { raw: string; record: NewKey } {
  const raw = `gps_${newToken()}`;
  return { raw, record: { name: "Tracker", apiKeyHash: hashToken(raw), apiKeyPrefix: raw.slice(0, 12) } };
}

const keyJson = (key: KeyRecord | null) =>
  key === null
    ? null
    : {
        id: key.id,
        prefix: key.apiKeyPrefix,
        createdAt: key.createdAt.toISOString(),
        lastUsedAt: key.lastUsedAt === null ? null : key.lastUsedAt.toISOString(),
      };

async function audit(request: Request, deps: GpsDeps, ctx: AuthContext, action: string, entityId: string | null) {
  await deps.audit.write({
    companyId: ctx.companyId,
    actorId: ctx.userId,
    actorRole: ctx.role,
    action,
    entityType: "GpsIntegration",
    entityId,
    ip: null,
    userAgent: request.headers.get("user-agent"),
  });
}

export function handleGetKey(request: Request, deps: GpsDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requireOwner(request, deps);
    return jsonResponse({ key: keyJson(await deps.repo.activeKey(ctx.companyId)) });
  });
}

/** The raw key appears only in the create and rotate responses. */
export function handleKeyAction(request: Request, deps: GpsDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requireOwner(request, deps);
    await requireWritable(request, deps, ctx);
    const { action } = await readJson(request, actionSchema);

    if (action === "revoke") {
      if ((await deps.repo.revokeKeys(ctx.companyId, deps.now())) === 0) throw new ApiError(404, "NO_ACTIVE_KEY");
      await audit(request, deps, ctx, "GPS_KEY_REVOKED", null);
      return jsonResponse({ ok: true });
    }

    const { raw, record } = generateApiKey();
    const created =
      action === "create"
        ? await deps.repo.createKey(ctx.companyId, record)
        : await deps.repo.rotateKey(ctx.companyId, record, deps.now());
    if (created === null) throw new ApiError(409, action === "create" ? "KEY_EXISTS" : "NO_ACTIVE_KEY");
    await audit(request, deps, ctx, action === "create" ? "GPS_KEY_CREATED" : "GPS_KEY_ROTATED", created.id);
    return jsonResponse({ apiKey: raw, key: keyJson(created) }, 201);
  });
}

export function handleGpsStatus(request: Request, deps: GpsDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("SETTINGS", "VIEW")(request, deps);
    const status = await deps.repo.status(ctx.companyId);
    return jsonResponse({
      vehiclesWithDevice: status.vehiclesWithDevice,
      vehiclesReporting: status.vehiclesReporting,
      lastPointAt: status.lastPointAt === null ? null : status.lastPointAt.toISOString(),
    });
  });
}