import type { Currency } from "@prisma/client";
import type { GuardDeps } from "@/server/auth/guards";
import type { CardPaymentProvider } from "@/server/billing/providers";
import type { PlanRepo } from "@/server/domain/ports";
import type { AddOnDeps } from "./addons";
import type { PlanFlags } from "./ports";

export interface PlanOffer extends PlanFlags {
  code: string;
  name: string;
  maxVehicles: number;
  maxUsers: number | null;
  monthlyPriceMinor: bigint;
  currency: Currency;
}

export type ActivatePlanResult = "activated" | "no_subscription" | "plan_not_found";

export interface BillingRepo {
  /** Active plans ordered by sortOrder. Prices come from the database (seeded from src/lib/catalog.ts). */
  listPlans(): Promise<PlanOffer[]>;
  /**
   * Scoped by companyId. Moves the company's subscription to the plan: status ACTIVE,
   * period now..now+periodDays, trialEndsAt and expiredAt cleared. Add-on rows are kept.
   */
  activatePlan(companyId: string, planCode: string, now: Date, periodDays: number): Promise<ActivatePlanResult>;
}

export interface BillingDeps extends GuardDeps, AddOnDeps {
  readonly appUrl: string;
  readonly plans: PlanRepo;
  readonly billing: BillingRepo;
  readonly payments: CardPaymentProvider;
}