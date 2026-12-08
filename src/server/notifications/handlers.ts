import { z } from "zod";
import { requireCompany } from "@/server/auth/guards";
import { ApiError, assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import type { UserRecord } from "@/server/ports";
import type { NotificationDeps, NotificationRow } from "./ports";
import { CHANNELS, isAvailable, isEnabled, type Capabilities } from "./preferences";

const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const markSchema = z.object({ ids: z.array(idSchema).min(1).max(100).optional(), all: z.boolean().optional() });
const preferenceSchema = z.object({ channel: z.enum(CHANNELS), enabled: z.boolean() });

const rowJson = (row: NotificationRow) => ({
  id: row.id,
  type: row.type,
  title: row.title,
  body: row.body,
  data: row.data,
  readAt: row.readAt === null ? null : row.readAt.toISOString(),
  createdAt: row.createdAt.toISOString(),
});

function parseListQuery(request: Request) {
  const params = new URL(request.url).searchParams;
  const rawLimit = params.get("limit");
  const limit = rawLimit === null ? 20 : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new ApiError(400, "INVALID_QUERY");
  const rawBefore = params.get("before");
  let before: Date | null = null;
  if (rawBefore !== null) {
    before = new Date(rawBefore);
    if (Number.isNaN(before.getTime())) throw new ApiError(400, "INVALID_QUERY");
  }
  const unread = params.get("unread");
  return { limit, before, unreadOnly: unread === "1" || unread === "true" };
}

/** Every signed-in user sees only their own notifications; the company and user come from the session. */
export function handleListNotifications(request: Request, deps: NotificationDeps): Promise<Response> {
  return handle(async () => {
    const { user, companyId } = await requireCompany(request, deps);
    const query = parseListQuery(request);
    const [items, unread] = await Promise.all([
      deps.repo.list(companyId, user.id, query),
      deps.repo.unreadCount(companyId, user.id),
    ]);
    return jsonResponse({ items: items.map(rowJson), unread });
  });
}

export function handleMarkRead(request: Request, deps: NotificationDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const { user, companyId } = await requireCompany(request, deps);
    const body = await readJson(request, markSchema);
    const now = deps.now();
    if (body.all === true) return jsonResponse({ updated: await deps.repo.markAllRead(companyId, user.id, now) });
    if (body.ids === undefined) throw new ApiError(400, "INVALID_BODY");
    return jsonResponse({ updated: await deps.repo.markRead(companyId, user.id, body.ids, now) });
  });
}

async function capabilitiesOf(deps: NotificationDeps, companyId: string, user: UserRecord): Promise<Capabilities> {
  const [subscriptions, chat] = await Promise.all([
    deps.repo.pushSubscriptions(companyId, user.id),
    deps.repo.telegramChat(companyId, user.id),
  ]);
  return { push: subscriptions.length > 0, telegram: chat !== null, sms: user.phone !== null, email: user.email !== null };
}

export function handleGetPreferences(request: Request, deps: NotificationDeps): Promise<Response> {
  return handle(async () => {
    const { user, companyId } = await requireCompany(request, deps);
    const [prefs, capabilities] = await Promise.all([
      deps.repo.preferences(companyId, user.id),
      capabilitiesOf(deps, companyId, user),
    ]);
    return jsonResponse({
      channels: CHANNELS.map((channel) => ({
        channel,
        enabled: isEnabled(prefs, channel),
        available: isAvailable(channel, capabilities),
      })),
    });
  });
}

export function handleSetPreference(request: Request, deps: NotificationDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const { user, companyId } = await requireCompany(request, deps);
    const body = await readJson(request, preferenceSchema);
    await deps.repo.setPreference(companyId, user.id, body.channel, body.enabled);
    return jsonResponse({ ok: true });
  });
}