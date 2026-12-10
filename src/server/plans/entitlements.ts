import type { AddOnCode, SubscriptionStatus } from "@prisma/client";
import { ApiError } from "@/server/http";
import { FEATURES, type EntitlementDeps, type EntitlementRecord, type Feature, type PlanFlags } from "./ports";

const DAY_MS = 86_400_000;

export const FEATURE_PLAN_FLAG: Record<Feature, keyof PlanFlags> = {
  gps: "includesGps",
  routing: "includesRouting",
  analytics: "includesAnalytics",
  inventory: "includesInventory",
  apiAccess: "includesApiAccess",
  telegram: "includesTelegram",
  sms: "includesSms",
};

/** Features that can also be bought as an add-on. telegram and sms come from the plan only. */
export const FEATURE_ADDON: Partial<Record<Feature, AddOnCode>> = {
  gps: "GPS",
  routing: "ROUTING",
  analytics: "ANALYTICS",
  inventory: "INVENTORY",
  apiAccess: "API_ACCESS",
};

export type BannerState =
  | { kind: "none" }
  | { kind: "trial"; daysLeft: number }
  | { kind: "expired"; endedAt: Date | null };

export interface SubscriptionState {
  planCode: string;
  /** Effective status: a trial or period past its end counts as EXPIRED even if nobody flipped the stored status. */
  status: SubscriptionStatus;
  readOnly: boolean;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date;
  daysLeft: number | null;
  banner: BannerState;
}

export function subscriptionExpiredError(planCode: string): ApiError {
  return new ApiError(402, "SUBSCRIPTION_EXPIRED", { upgrade: true, planCode, readOnly: true });
}

/** Pure. The end date is exclusive: at the exact end the company is already expired. */
export function deriveSubscriptionState(record: EntitlementRecord, now: Date): SubscriptionState {
  const endsAt =
    record.status === "TRIAL" ? (record.trialEndsAt ?? record.currentPeriodEnd) : record.currentPeriodEnd;
  const ended = record.status === "EXPIRED" || endsAt.getTime() <= now.getTime();
  const status: SubscriptionStatus = ended ? "EXPIRED" : record.status;

  const daysLeft =
    status === "TRIAL" ? Math.max(1, Math.ceil((endsAt.getTime() - now.getTime()) / DAY_MS)) : null;

  let banner: BannerState = { kind: "none" };
  if (status === "EXPIRED") {
    const endedAt = record.status === "EXPIRED" ? (record.expiredAt ?? endsAt) : endsAt;
    banner = { kind: "expired", endedAt };
  } else if (status === "TRIAL" && daysLeft !== null) {
    banner = { kind: "trial", daysLeft };
  }

  return {
    planCode: record.plan.code,
    status,
    readOnly: status === "EXPIRED",
    trialEndsAt: record.trialEndsAt,
    currentPeriodEnd: record.currentPeriodEnd,
    daysLeft,
    banner,
  };
}

/** Pure. Plan flags plus active add-ons. An expired company has no features. */
export function resolveFeatures(record: EntitlementRecord, now: Date): Feature[] {
  if (deriveSubscriptionState(record, now).readOnly) return [];
  const activeAddOns = new Set<AddOnCode>(
    record.addOns
      .filter((addOn) => addOn.expiresAt === null || addOn.expiresAt.getTime() > now.getTime())
      .map((addOn) => addOn.code),
  );
  const result: Feature[] = [];
  for (const feature of FEATURES) {
    const addOnCode = FEATURE_ADDON[feature];
    const included = record.plan[FEATURE_PLAN_FLAG[feature]];
    if (included || (addOnCode !== undefined && activeAddOns.has(addOnCode))) result.push(feature);
  }
  return result;
}

/** The one gate every gated module uses. companyId must come from the session or from a verified API key. */
export async function hasFeature(deps: EntitlementDeps, companyId: string, feature: Feature): Promise<boolean> {
  const record = await deps.entitlements.read(companyId);
  if (record === null) return false;
  return resolveFeatures(record, deps.now()).includes(feature);
}

export async function listFeatures(deps: EntitlementDeps, companyId: string): Promise<Feature[]> {
  const record = await deps.entitlements.read(companyId);
  return record === null ? [] : resolveFeatures(record, deps.now());
}

/** For the billing page and the app banner. Null when the company has no subscription. */
export async function getSubscriptionState(
  deps: EntitlementDeps,
  companyId: string,
): Promise<SubscriptionState | null> {
  const record = await deps.entitlements.read(companyId);
  return record === null ? null : deriveSubscriptionState(record, deps.now());
}

/** The ONE helper that blocks writes of an expired company. Reads stay open. */
export async function assertWritable(deps: EntitlementDeps, companyId: string): Promise<SubscriptionState> {
  const record = await deps.entitlements.read(companyId);
  if (record === null) throw new ApiError(402, "NO_SUBSCRIPTION", { upgrade: true });
  const state = deriveSubscriptionState(record, deps.now());
  if (state.readOnly) throw subscriptionExpiredError(state.planCode);
  return state;
}
