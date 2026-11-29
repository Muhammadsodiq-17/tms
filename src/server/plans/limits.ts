import type { PlanRepo } from "@/server/domain/ports";
import { ApiError } from "@/server/http";

export type LimitedResource = "vehicles" | "users";
export type EffectiveStatus = "TRIAL" | "ACTIVE" | "EXPIRED";

export interface PlanUsage {
  plan: { code: string; name: string; maxVehicles: number; maxUsers: number | null };
  status: EffectiveStatus;
  trialEndsAt: Date | null;
  vehicles: { used: number; max: number };
  users: { used: number; max: number | null };
}

/** "0/5", or just the number when the plan has no limit. */
export function usageLabel(used: number, max: number | null): string {
  return max === null ? `${used}` : `${used}/${max}`;
}

export function limitReachedError(resource: LimitedResource, used: number, max: number, planCode: string): ApiError {
  return new ApiError(403, "PLAN_LIMIT_REACHED", { resource, used, max, planCode, upgrade: true });
}

/** A trial whose end date has passed counts as expired even if nobody flipped the status yet. */
export async function getPlanUsage(plans: PlanRepo, companyId: string, now: Date): Promise<PlanUsage> {
  const subscription = await plans.subscription(companyId);
  if (subscription === null) throw new ApiError(403, "NO_SUBSCRIPTION", { upgrade: true });
  const [vehicles, users] = await Promise.all([plans.countActiveVehicles(companyId), plans.countSeatUsers(companyId)]);
  const expired =
    subscription.status === "EXPIRED" ||
    (subscription.status === "TRIAL" && subscription.trialEndsAt !== null && subscription.trialEndsAt <= now);
  return {
    plan: subscription.plan,
    status: expired ? "EXPIRED" : subscription.status,
    trialEndsAt: subscription.trialEndsAt,
    vehicles: { used: vehicles, max: subscription.plan.maxVehicles },
    users: { used: users, max: subscription.plan.maxUsers },
  };
}

export function assertWithinLimit(usage: PlanUsage, resource: LimitedResource): void {
  if (usage.status === "EXPIRED") {
    throw new ApiError(403, "SUBSCRIPTION_EXPIRED", { upgrade: true, planCode: usage.plan.code });
  }
  const { used, max } = usage[resource];
  if (max !== null && used >= max) throw limitReachedError(resource, used, max, usage.plan.code);
}

/** Call before creating a vehicle or a user. Returns the usage so callers can reuse the limit. */
export async function checkCanCreate(
  plans: PlanRepo,
  companyId: string,
  resource: LimitedResource,
  now: Date,
): Promise<PlanUsage> {
  const usage = await getPlanUsage(plans, companyId, now);
  assertWithinLimit(usage, resource);
  return usage;
}