import { AddOnCode } from "@prisma/client";
import { z } from "zod";
import { requirePermission } from "@/server/auth/guards";
import { ApiError, assertSameOrigin, handle, jsonResponse, phoneField, readJson, zEnum } from "@/server/http";
import {
  deactivateAddOn,
  listAddOns,
  requestAddOn,
  requestEnterpriseContact,
  type AddOnView,
} from "./addons";
import type { BillingDeps, PlanOffer } from "./billing-ports";
import {
  FEATURE_PLAN_FLAG,
  getSubscriptionState,
  listFeatures,
  type BannerState,
  type SubscriptionState,
} from "./entitlements";
import { getPlanUsage } from "./limits";
import { FEATURES } from "./ports";

export const BILLING_PERIOD_DAYS = 30;

/** The trial plan is never bought, and the enterprise plan is sold by contact only. */
const NOT_SELF_SERVE: readonly string[] = ["TRIAL", "ENTERPRISE"];

const isSelfServe = (planCode: string): boolean => !NOT_SELF_SERVE.includes(planCode);
const iso = (date: Date | null): string | null => (date === null ? null : date.toISOString());

function serializeBanner(banner: BannerState) {
  if (banner.kind === "trial") return { kind: banner.kind, daysLeft: banner.daysLeft };
  if (banner.kind === "expired") return { kind: banner.kind, endedAt: iso(banner.endedAt) };
  return { kind: banner.kind };
}

function serializeState(state: SubscriptionState) {
  return {
    planCode: state.planCode,
    status: state.status,
    readOnly: state.readOnly,
    trialEndsAt: iso(state.trialEndsAt),
    currentPeriodEnd: state.currentPeriodEnd.toISOString(),
    daysLeft: state.daysLeft,
    banner: serializeBanner(state.banner),
  };
}

function serializePlan(plan: PlanOffer, currentCode: string | null) {
  return {
    code: plan.code,
    name: plan.name,
    maxVehicles: plan.maxVehicles,
    maxUsers: plan.maxUsers,
    monthlyPriceMinor: plan.monthlyPriceMinor.toString(),
    currency: plan.currency,
    features: Object.fromEntries(FEATURES.map((feature) => [feature, plan[FEATURE_PLAN_FLAG[feature]]])),
    selfServe: isSelfServe(plan.code),
    current: plan.code === currentCode,
  };
}

function serializeAddOn(view: AddOnView) {
  return {
    code: view.code,
    name: view.name,
    monthlyPriceMinor: view.monthlyPriceMinor.toString(),
    currency: view.currency,
    state: view.state,
    activeUntil: iso(view.activeUntil),
  };
}

async function requireBillingEditor(request: Request, deps: BillingDeps) {
  assertSameOrigin(request, deps.appUrl);
  return requirePermission("SETTINGS", "EDIT")(request, deps);
}

// ───── GET /api/billing/subscription ─────

export function handleGetSubscription(request: Request, deps: BillingDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("SETTINGS", "VIEW")(request, deps);
    const [state, features, plans] = await Promise.all([
      getSubscriptionState(deps, ctx.companyId),
      listFeatures(deps, ctx.companyId),
      deps.billing.listPlans(),
    ]);
    const usage = state === null ? null : await getPlanUsage(deps.plans, ctx.companyId, deps.now());
    return jsonResponse({
      subscription: state === null ? null : serializeState(state),
      usage: usage === null ? null : { vehicles: usage.vehicles, users: usage.users },
      features,
      plans: plans.map((plan) => serializePlan(plan, state === null ? null : state.planCode)),
      stubActivation: deps.allowStubActivation,
    });
  });
}

// ───── POST /api/billing/subscription ─────

/** Plans change only through an approved request (see requests.ts). Kept so old clients get a clear answer. */
export function handleActivatePlan(request: Request, deps: BillingDeps): Promise<Response> {
  return handle(async () => {
    await requireBillingEditor(request, deps);
    throw new ApiError(409, "PLAN_CHANGE_REQUIRES_APPROVAL");
  });
}

// ───── GET and POST /api/billing/addons ─────

export function handleListAddOns(request: Request, deps: BillingDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("SETTINGS", "VIEW")(request, deps);
    const views = await listAddOns(deps, ctx.companyId);
    return jsonResponse({ addOns: views.map(serializeAddOn), stubActivation: deps.allowStubActivation });
  });
}

const addOnCode = zEnum(Object.values(AddOnCode));
const addOnActionBody = z.object({ code: addOnCode, action: zEnum(["activate", "deactivate"] as const) });

export function handleAddOnAction(request: Request, deps: BillingDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requireBillingEditor(request, deps);
    const body = await readJson(request, addOnActionBody);
    if (body.action === "activate") throw new ApiError(409, "PLAN_CHANGE_REQUIRES_APPROVAL");
    await deactivateAddOn(deps, ctx.companyId, body.code);
    const views = await listAddOns(deps, ctx.companyId);
    return jsonResponse({ addOns: views.map(serializeAddOn), stubActivation: deps.allowStubActivation });
  });
}

// ───── POST /api/billing/request ─────

const contactFields = {
  contactName: z.string().trim().min(2).max(120),
  contactPhone: phoneField,
  note: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .transform((value) => (value === undefined || value === "" ? null : value)),
};

const requestBody = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("ADDON"), code: addOnCode, ...contactFields }),
  z.object({ kind: z.literal("ENTERPRISE"), ...contactFields }),
]);

/** Stays open for expired companies: asking to buy is exactly what they need to do. */
export function handleBillingRequest(request: Request, deps: BillingDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requireBillingEditor(request, deps);
    const body = await readJson(request, requestBody);
    const contact = { contactName: body.contactName, contactPhone: body.contactPhone, note: body.note };
    const lead =
      body.kind === "ADDON"
        ? await requestAddOn(deps, ctx.companyId, ctx.userId, body.code, contact)
        : await requestEnterpriseContact(deps, ctx.companyId, ctx.userId, contact);
    return jsonResponse({ leadId: lead.id, kind: lead.kind, status: lead.status }, 201);
  });
}
