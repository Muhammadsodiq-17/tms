import type { AddOnCode, SubscriptionStatus } from "@prisma/client";

export const FEATURES = ["gps", "routing", "analytics", "inventory", "apiAccess", "telegram", "sms"] as const;
export type Feature = (typeof FEATURES)[number];

export interface PlanFlags {
  includesGps: boolean;
  includesRouting: boolean;
  includesAnalytics: boolean;
  includesInventory: boolean;
  includesApiAccess: boolean;
  includesTelegram: boolean;
  includesSms: boolean;
}

export interface EntitlementPlan extends PlanFlags {
  code: string;
  name: string;
}

export interface EntitlementAddOn {
  code: AddOnCode;
  activatedAt: Date;
  expiresAt: Date | null;
}

export interface EntitlementRecord {
  status: SubscriptionStatus;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date;
  expiredAt: Date | null;
  plan: EntitlementPlan;
  addOns: EntitlementAddOn[];
}

export interface EntitlementRepo {
  /** Only this company's subscription, its plan flags and its add-on rows. Null when it has no subscription. */
  read(companyId: string): Promise<EntitlementRecord | null>;
}

export interface EntitlementDeps {
  readonly entitlements: EntitlementRepo;
  readonly now: () => Date;
}
