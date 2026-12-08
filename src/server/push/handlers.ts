import { z } from "zod";
import { requireCompany } from "@/server/auth/guards";
import { ApiError, assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import { MAX_PUSH_SUBSCRIPTIONS, type NotificationDeps } from "@/server/notifications/ports";

const keyPart = z.string().min(1).max(200).regex(/^[A-Za-z0-9_-]+$/);
const endpoint = z
  .string()
  .max(2048)
  .refine((value) => {
    try {
      return new URL(value).protocol === "https:";
    } catch {
      return false;
    }
  });
const subscribeSchema = z.object({ endpoint, keys: z.object({ p256dh: keyPart, auth: keyPart }) });
const unsubscribeSchema = z.object({ endpoint });

const PUBLIC_KEY = /^[A-Za-z0-9_-]{80,100}$/;

/** The public application server key, or null when push is not set up. It is not a secret. */
export function handlePushConfig(
  request: Request,
  deps: NotificationDeps,
  publicKey: string | undefined,
): Promise<Response> {
  return handle(async () => {
    const { user, companyId } = await requireCompany(request, deps);
    const subscriptions = await deps.repo.pushSubscriptions(companyId, user.id);
    return jsonResponse({
      publicKey: publicKey !== undefined && PUBLIC_KEY.test(publicKey) ? publicKey : null,
      subscribed: subscriptions.length > 0,
    });
  });
}

export function handleSubscribe(request: Request, deps: NotificationDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const { user, companyId } = await requireCompany(request, deps);
    const body = await readJson(request, subscribeSchema);
    const result = await deps.repo.addPushSubscription(
      companyId,
      user.id,
      { endpoint: body.endpoint, p256dh: body.keys.p256dh, auth: body.keys.auth },
      MAX_PUSH_SUBSCRIPTIONS,
    );
    if (result === "LIMIT") throw new ApiError(409, "PUSH_LIMIT");
    return jsonResponse({ ok: true }, 201);
  });
}

export function handleUnsubscribe(request: Request, deps: NotificationDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const { user, companyId } = await requireCompany(request, deps);
    const body = await readJson(request, unsubscribeSchema);
    return jsonResponse({ removed: await deps.repo.removePushSubscription(companyId, user.id, body.endpoint) });
  });
}