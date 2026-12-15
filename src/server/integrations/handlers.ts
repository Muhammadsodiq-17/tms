import type { GuardDeps } from "@/server/auth/guards";
import { requireSuperadmin } from "@/server/auth/require-superadmin";
import { assertSameOrigin, handle, jsonResponse } from "@/server/http";
import { checkIntegrations, type HealthCheck } from "./health";
import { INTEGRATIONS, type IntegrationId } from "./registry";

export interface IntegrationAdminDeps extends Pick<GuardDeps, "sessions" | "users"> {
  readonly appUrl: string;
  env(): Readonly<Record<string, string | undefined>>;
  readonly checks: Partial<Record<IntegrationId, HealthCheck>>;
  purgeWebhookLogs(): Promise<unknown>;
}

/** Modes only: no network and no secret values. */
export function handleListIntegrations(request: Request, deps: IntegrationAdminDeps): Promise<Response> {
  return handle(async () => {
    await requireSuperadmin(request, deps);
    const env = deps.env();
    return jsonResponse({
      items: INTEGRATIONS.map(({ id, modeVar }) => ({ id, mode: env[modeVar] === "live" ? "live" : "stub" })),
    });
  });
}

export function handleCheckIntegrations(request: Request, deps: IntegrationAdminDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    await requireSuperadmin(request, deps);
    await deps.purgeWebhookLogs().catch(() => undefined);
    return jsonResponse({ items: await checkIntegrations(deps.env(), deps.checks) });
  });
}