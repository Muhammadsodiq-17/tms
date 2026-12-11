import { AddOnCode } from "@prisma/client";
import { z } from "zod";
import { PLAN_CODES } from "@/lib/catalog";
import { requirePermission } from "@/server/auth/guards";
import { ApiError, assertSameOrigin, handle, jsonResponse, phoneField, readJson, zEnum } from "@/server/http";
import {
  activateAddOn,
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

const activatePlanBody = z.object({ planCode: zEnum(PLAN_CODES) });

export function handleActivatePlan(request: Request, deps: BillingDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requireBillingEditor(request, deps);
    const body = await readJson(request, activatePlanBody);

    const plan = (await deps.billing.listPlans()).find((offer) => offer.code === body.planCode);
    if (plan === undefined) throw new ApiError(404, "PLAN_NOT_FOUND");
    if (!isSelfServe(plan.code)) {
      throw new ApiError(409, "PLAN_NOT_PURCHASABLE", { planCode: plan.code, contact: plan.code === "ENTERPRISE" });
    }
    if (deps.payments.name === "stub" && !deps.allowStubActivation) throw new ApiError(403, "STUB_NOT_ALLOWED");
    if ((await getSubscriptionState(deps, ctx.companyId)) === null) {
      throw new ApiError(402, "NO_SUBSCRIPTION", { upgrade: true });
    }

    const now = deps.now();
    const checkout = await deps.payments.createCheckout({
      reference: `${ctx.companyId}-${plan.code}-${now.getTime()}`,
      companyId: ctx.companyId,
      description: `${plan.name}, ${BILLING_PERIOD_DAYS} days`,
      amountMinor: plan.monthlyPriceMinor,
      currency: plan.currency,
    });
    if (!checkout.ok) throw new ApiError(503, "PAYMENT_PROVIDER_UNAVAILABLE", { reason: checkout.reason });
    if (checkout.status === "PENDING") {
      return jsonResponse({ status: "PENDING", checkoutUrl: checkout.checkoutUrl }, 202);
    }

    const result = await deps.billing.activatePlan(ctx.companyId, plan.code, now, BILLING_PERIOD_DAYS);
    if (result === "no_subscription") throw new ApiError(402, "NO_SUBSCRIPTION", { upgrade: true });
    if (result === "plan_not_found") throw new ApiError(404, "PLAN_NOT_FOUND");

    const state = await getSubscriptionState(deps, ctx.companyId);
    return jsonResponse({
      status: "ACTIVE",
      planCode: plan.code,
      subscription: state === null ? null : serializeState(state),
    });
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
    if (body.action === "activate") await activateAddOn(deps, ctx.companyId, body.code, "stub");
    else await deactivateAddOn(deps, ctx.companyId, body.code);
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
