import { ADD_ONS, PLANS, type PlanSeed } from "@/lib/catalog";
import { createStubCardProvider, type CardPaymentProvider, type CheckoutRequest } from "@/server/billing/providers";
import type { PlanRepo } from "@/server/domain/ports";
import type { AddOnRepo, LeadRecord } from "@/server/plans/addons";
import type { BillingDeps, BillingRepo, PlanOffer } from "@/server/plans/billing-ports";
import type { EntitlementPlan } from "@/server/plans/ports";
import { createEntitlementWorld, DAY_MS, type EntitlementWorld } from "./entitlements";
import { createTestWorld, type TestWorld } from "./memory";

export type StoredLead = LeadRecord & { companyId: string; requestedById: string };

/** In-memory AddOnRepo on top of the entitlement world. Same behaviour as the Prisma adapter. */
export function createMemoryAddOnRepo(world: EntitlementWorld) {
  const leads: StoredLead[] = [];
  const calls = { activate: 0, deactivate: 0 };
  let seq = 0;
  const isActive = (expiresAt: Date | null): boolean => expiresAt === null || expiresAt.getTime() > world.clock.value;

  const repo: AddOnRepo = {
    async listCatalog() {
      return ADD_ONS.map((entry) => ({
        code: entry.code,
        name: entry.name,
        monthlyPriceMinor: entry.monthlyPriceMinor,
        currency: entry.currency,
      }));
    },
    async openLeadCodes(companyId) {
      return leads
        .filter((lead) => lead.companyId === companyId && (lead.status === "NEW" || lead.status === "CONTACTED"))
        .flatMap((lead) => (lead.addOnCode === null ? [] : [lead.addOnCode]));
    },
    async createLead(companyId, input) {
      seq += 1;
      const stored: StoredLead = {
        id: `lead_${seq}`,
        companyId,
        requestedById: input.requestedById,
        kind: input.kind,
        addOnCode: input.addOnCode,
        status: "NEW",
        contactName: input.contactName,
        contactPhone: input.contactPhone,
        note: input.note,
        createdAt: new Date(world.clock.value),
      };
      leads.push(stored);
      return {
        id: stored.id,
        kind: stored.kind,
        addOnCode: stored.addOnCode,
        status: stored.status,
        contactName: stored.contactName,
        contactPhone: stored.contactPhone,
        note: stored.note,
        createdAt: stored.createdAt,
      };
    },
    async activate(companyId, code) {
      calls.activate += 1;
      const record = await world.deps.entitlements.read(companyId);
      if (record === null) return "no_subscription";
      const row = record.addOns.find((addOn) => addOn.code === code);
      if (row !== undefined && isActive(row.expiresAt)) return "already_active";
      world.grantAddOn(companyId, code, null);
      for (const lead of leads) {
        if (lead.companyId === companyId && lead.addOnCode === code && lead.status !== "CLOSED") lead.status = "CLOSED";
      }
      return "activated";
    },
    async deactivate(companyId, code, now) {
      calls.deactivate += 1;
      const record = await world.deps.entitlements.read(companyId);
      if (record === null) return "no_subscription";
      const row = record.addOns.find((addOn) => addOn.code === code);
      if (row === undefined || !isActive(row.expiresAt)) return "not_active";
      world.grantAddOn(companyId, code, now);
      return "deactivated";
    },
  };
  return { repo, leads, calls };
}

function toEntitlementPlan(seed: PlanSeed): EntitlementPlan {
  return {
    code: seed.code,
    name: seed.name,
    includesGps: seed.includesGps,
    includesRouting: seed.includesRouting,
    includesAnalytics: seed.includesAnalytics,
    includesInventory: seed.includesInventory,
    includesApiAccess: seed.includesApiAccess,
    includesTelegram: seed.includesTelegram,
    includesSms: seed.includesSms,
  };
}

function toOffer(seed: PlanSeed): PlanOffer {
  return {
    ...toEntitlementPlan(seed),
    maxVehicles: seed.maxVehicles,
    maxUsers: seed.maxUsers,
    monthlyPriceMinor: seed.monthlyPriceMinor,
    currency: seed.currency,
  };
}

export interface PlanActivation {
  companyId: string;
  planCode: string;
  periodDays: number;
}

export interface BillingWorldOptions {
  allowStubActivation?: boolean;
  payments?: CardPaymentProvider;
}

export interface BillingWorld {
  readonly auth: TestWorld;
  readonly ent: EntitlementWorld;
  readonly deps: BillingDeps;
  readonly leads: StoredLead[];
  readonly checkouts: CheckoutRequest[];
  readonly activations: PlanActivation[];
  /** Creates the company in the auth world and gives it a running trial. */
  addCompany(name: string, ownerPhone: string): { companyId: string; ownerId: string };
  setUsage(companyId: string, usage: { vehicles: number; users: number }): void;
}

export function createBillingWorld(options: BillingWorldOptions = {}): BillingWorld {
  const auth = createTestWorld();
  const ent = createEntitlementWorld();
  const { repo: addOns, leads } = createMemoryAddOnRepo(ent);
  const checkouts: CheckoutRequest[] = [];
  const activations: PlanActivation[] = [];
  const usage = new Map<string, { vehicles: number; users: number }>();

  const baseProvider = options.payments ?? createStubCardProvider();
  const payments: CardPaymentProvider = {
    name: baseProvider.name,
    async createCheckout(request) {
      checkouts.push(request);
      return baseProvider.createCheckout(request);
    },
  };

  const billing: BillingRepo = {
    async listPlans() {
      return PLANS.map(toOffer);
    },
    async activatePlan(companyId, planCode, now, periodDays) {
      const seed = PLANS.find((plan) => plan.code === planCode);
      if (seed === undefined) return "plan_not_found";
      const record = await ent.deps.entitlements.read(companyId);
      if (record === null) return "no_subscription";
      const base =
        record.status === "ACTIVE" && record.currentPeriodEnd.getTime() > now.getTime()
          ? record.currentPeriodEnd
          : now;
      activations.push({ companyId, planCode, periodDays });
      ent.setSubscription(companyId, {
        ...record,
        status: "ACTIVE",
        trialEndsAt: null,
        expiredAt: null,
        currentPeriodEnd: new Date(base.getTime() + periodDays * DAY_MS),
        plan: toEntitlementPlan(seed),
      });
      return "activated";
    },
  };

  const plans: PlanRepo = {
    async subscription(companyId) {
      const record = await ent.deps.entitlements.read(companyId);
      if (record === null) return null;
      const seed = PLANS.find((plan) => plan.code === record.plan.code);
      return {
        status: record.status,
        trialEndsAt: record.trialEndsAt,
        currentPeriodEnd: record.currentPeriodEnd,
        plan: {
          code: record.plan.code,
          name: record.plan.name,
          maxVehicles: seed?.maxVehicles ?? 1,
          maxUsers: seed?.maxUsers ?? null,
        },
      };
    },
    async countActiveVehicles(companyId) {
      return usage.get(companyId)?.vehicles ?? 0;
    },
    async countSeatUsers(companyId) {
      return usage.get(companyId)?.users ?? 1;
    },
  };

  const deps: BillingDeps = {
    sessions: auth.deps.sessions,
    users: auth.deps.users,
    engine: auth.deps.engine,
    appUrl: auth.deps.appUrl,
    now: ent.deps.now,
    entitlements: ent.deps.entitlements,
    addOns,
    allowStubActivation: options.allowStubActivation ?? true,
    plans,
    billing,
    payments,
  };

  return {
    auth,
    ent,
    deps,
    leads,
    checkouts,
    activations,
    addCompany(name, ownerPhone) {
      const created = auth.addCompany(name, ownerPhone);
      ent.setSubscription(created.companyId);
      return created;
    },
    setUsage(companyId, value) {
      usage.set(companyId, value);
    },
  };
}