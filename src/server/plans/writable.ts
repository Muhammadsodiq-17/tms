import { requireCompany, type GuardDeps } from "@/server/auth/guards";
import { assertWritable } from "./entitlements";
import type { EntitlementRepo } from "./ports";

export interface WritableDeps extends Pick<GuardDeps, "sessions" | "users"> {
  readonly now?: () => Date;
  /** Module deps without entitlements are not checked: requireWritable does nothing for them. */
  readonly entitlements?: EntitlementRepo;
}

/**
 * Opt-in write block for an expired company. Call it right after the permission check:
 *   const ctx = await requirePermission("VEHICLES", "EDIT")(request, deps);
 *   await requireWritable(request, deps, ctx);
 * The company comes from the verified ctx or from the session, never from the request.
 * Throws 402 SUBSCRIPTION_EXPIRED (or NO_SUBSCRIPTION). Reads are never blocked.
 */
export async function requireWritable(
  request: Request,
  deps: WritableDeps,
  ctx?: { readonly companyId: string },
): Promise<void> {
  const entitlements = deps.entitlements;
  if (entitlements === undefined) return;
  const companyId = ctx?.companyId ?? (await requireCompany(request, deps)).companyId;
  await assertWritable({ entitlements, now: deps.now ?? (() => new Date()) }, companyId);
}