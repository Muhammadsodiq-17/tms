import type { AddOnCode } from "@prisma/client";
import type {
  EntitlementDeps,
  EntitlementPlan,
  EntitlementRecord,
  EntitlementRepo,
  PlanFlags,
} from "@/server/plans/ports";

export const DAY_MS = 86_400_000;

const NO_FLAGS: PlanFlags = {
  includesGps: false,
  includesRouting: false,
  includesAnalytics: false,
  includesInventory: false,
  includesApiAccess: false,
  includesTelegram: false,
  includesSms: false,
};

export function makePlan(code = "TRIAL", flags: Partial<PlanFlags> = {}): EntitlementPlan {
  return { code, name: code, ...NO_FLAGS, ...flags };
}

export interface EntitlementWorld {
  readonly deps: EntitlementDeps;
  readonly clock: { value: number };
  /** Creates or replaces the company's subscription. Default: a TRIAL that ends in 14 days. */
  setSubscription(companyId: string, overrides?: Partial<EntitlementRecord>): void;
  grantAddOn(companyId: string, code: AddOnCode, expiresAt?: Date | null): void;
  clearSubscription(companyId: string): void;
  /** Every companyId the repo was asked about, in order. Used to prove scoping. */
  readonly reads: string[];
}

export function createEntitlementWorld(): EntitlementWorld {
  const clock = { value: Date.UTC(2026, 11, 10, 12, 0, 0) };
  const now = (): Date => new Date(clock.value);
  const records = new Map<string, EntitlementRecord>();
  const reads: string[] = [];

  const repo: EntitlementRepo = {
    async read(companyId) {
      reads.push(companyId);
      const record = records.get(companyId);
      return record === undefined ? null : { ...record, addOns: record.addOns.map((addOn) => ({ ...addOn })) };
    },
  };

  return {
    deps: { entitlements: repo, now },
    clock,
    reads,
    setSubscription(companyId, overrides = {}) {
      const end = new Date(clock.value + 14 * DAY_MS);
      records.set(companyId, {
        status: "TRIAL",
        trialEndsAt: end,
        currentPeriodEnd: end,
        expiredAt: null,
        plan: makePlan(),
        addOns: [],
        ...overrides,
      });
    },
    grantAddOn(companyId, code, expiresAt = null) {
      const record = records.get(companyId);
      if (record === undefined) throw new Error(`no subscription for ${companyId}`);
      record.addOns = record.addOns.filter((addOn) => addOn.code !== code);
      record.addOns.push({ code, activatedAt: now(), expiresAt });
    },
    clearSubscription(companyId) {
      records.delete(companyId);
    },
  };
}
