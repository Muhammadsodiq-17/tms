import { AddOnCode, type Role } from "@prisma/client";
import { z } from "zod";
import { PLAN_CODES } from "@/lib/catalog";
import type { AuditRecord } from "@/server/audit/port";
import { requirePermission } from "@/server/auth/guards";
import { requireSuperadmin } from "@/server/auth/require-superadmin";
import { ApiError, assertSameOrigin, getRequestMeta, handle, jsonResponse, readJson, zEnum } from "@/server/http";
import type { AnyEvent } from "@/server/notifications/events";
import { ADDON_FEATURE, listAddOns } from "./addons";
import { BILLING_PERIOD_DAYS } from "./billing-handlers";
import type { BillingDeps, PlanOffer } from "./billing-ports";
import { FEATURE_PLAN_FLAG, getSubscriptionState } from "./entitlements";

export type PlanRequestStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface PlanRequestRecord {
  id: string;
  companyId: string;
  planCode: string | null;
  addOns: AddOnCode[];
  note: string | null;
  status: PlanRequestStatus;
  decisionReason: string | null;
  createdAt: Date;
  decidedAt: Date | null;
}

export interface PendingPlanRequest extends PlanRequestRecord {
  companyName: string;
  currentPlanCode: string | null;
}

export interface NewPlanRequest {
  companyId: string;
  requestedById: string;
  planCode: string | null;
  addOns: AddOnCode[];
  note: string | null;
}

export interface Decision {
  decidedById: string;
  now: Date;
}

/** Every write stores its audit entry in the same transaction. */
export interface PlanRequestRepo {
  create(input: NewPlanRequest, audit: AuditRecord): Promise<PlanRequestRecord | "already_pending">;
  latest(companyId: string): Promise<PlanRequestRecord | null>;
  find(id: string): Promise<PlanRequestRecord | null>;
  listPending(): Promise<PendingPlanRequest[]>;
  /** Claims the PENDING row and applies plan and add-ons atomically. */
  approve(id: string, decision: Decision & { periodDays: number }, audit: AuditRecord): Promise<"approved" | "not_pending">;
  reject(id: string, decision: Decision & { reason: string }, audit: AuditRecord): Promise<"rejected" | "not_pending">;
}

/**
 * Door for a later automatic approval: a Click/Payme webhook implements this by calling
 * approvePlanRequest after it has verified the payment. Not implemented yet.
 */
export interface PaymentConfirmationPort {
  onPaymentConfirmed(planRequestId: string): Promise<void>;
}

export interface PlanRequestDeps extends BillingDeps {
  readonly requests: PlanRequestRepo;
  notify(event: AnyEvent): Promise<void>;
}

export interface Actor {
  userId: string;
  role: Role;
  ip: string | null;
  userAgent: string | null;
}

export function exceedsLimits(
  plan: Pick<PlanOffer, "maxVehicles" | "maxUsers">,
  usage: { vehicles: number; users: number },
): boolean {
  return usage.vehicles > plan.maxVehicles || (plan.maxUsers !== null && usage.users > plan.maxUsers);
}

function auditOf(actor: Actor, companyId: string, action: string, entityId: string | null, after: AuditRecord["after"]): AuditRecord {
  return {
    companyId,
    actorId: actor.userId,
    actorRole: actor.role,
    action,
    entityType: "PlanChangeRequest",
    entityId,
    after,
    ip: actor.ip,
    userAgent: actor.userAgent,
  };
}

async function findPlan(deps: PlanRequestDeps, code: string): Promise<PlanOffer> {
  const plan = (await deps.billing.listPlans()).find((offer) => offer.code === code);
  if (plan === undefined) throw new ApiError(404, "PLAN_NOT_FOUND");
  return plan;
}

async function pendingRequest(deps: PlanRequestDeps, id: string): Promise<PlanRequestRecord> {
  const found = await deps.requests.find(id);
  if (found === null) throw new ApiError(404, "NOT_FOUND");
  if (found.status !== "PENDING") throw new ApiError(409, "REQUEST_NOT_PENDING");
  return found;
}

/** A failed notification never undoes a decision. */
async function notifyDecision(deps: PlanRequestDeps, companyId: string, approved: boolean, reason: string | null): Promise<void> {
  try {
    await deps.notify({ type: "PLAN_REQUEST_DECIDED", companyId, payload: { approved, reason } });
  } catch (error) {
    console.error("[plan-request] notify failed:", error instanceof Error ? error.message : "unknown");
  }
}

export async function approvePlanRequest(deps: PlanRequestDeps, id: string, actor: Actor): Promise<void> {
  const request = await pendingRequest(deps, id);
  if (request.planCode !== null) {
    const plan = await findPlan(deps, request.planCode);
    const [vehicles, users] = await Promise.all([
      deps.plans.countActiveVehicles(request.companyId),
      deps.plans.countSeatUsers(request.companyId),
    ]);
    if (exceedsLimits(plan, { vehicles, users })) {
      throw new ApiError(409, "PLAN_LIMIT_EXCEEDED", {
        vehicles,
        maxVehicles: plan.maxVehicles,
        users,
        maxUsers: plan.maxUsers,
      });
    }
  }
  const result = await deps.requests.approve(
    id,
    { decidedById: actor.userId, now: deps.now(), periodDays: BILLING_PERIOD_DAYS },
    auditOf(actor, request.companyId, "PLAN_REQUEST_APPROVED", id, { planCode: request.planCode, addOns: request.addOns.join(",") }),
  );
  if (result === "not_pending") throw new ApiError(409, "REQUEST_NOT_PENDING");
  await notifyDecision(deps, request.companyId, true, null);
}

export async function rejectPlanRequest(deps: PlanRequestDeps, id: string, actor: Actor, reason: string): Promise<void> {
  const request = await pendingRequest(deps, id);
  const result = await deps.requests.reject(
    id,
    { decidedById: actor.userId, now: deps.now(), reason },
    auditOf(actor, request.companyId, "PLAN_REQUEST_REJECTED", id, { reason }),
  );
  if (result === "not_pending") throw new ApiError(409, "REQUEST_NOT_PENDING");
  await notifyDecision(deps, request.companyId, false, reason);
}

const submitBody = z.object({
  planCode: zEnum(PLAN_CODES).nullable().default(null),
  addOns: z.array(zEnum(Object.values(AddOnCode))).max(5).default([]),
  note: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .transform((value) => (value === undefined || value === "" ? null : value)),
});

const decisionBody = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve") }),
  z.object({ action: z.literal("reject"), reason: z.string().trim().min(3).max(500) }),
]);

// GET /api/billing/plan-requests
export function handleGetPlanRequest(request: Request, deps: PlanRequestDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("SETTINGS", "VIEW")(request, deps);
    return jsonResponse({ request: await deps.requests.latest(ctx.companyId) });
  });
}

// POST /api/billing/plan-requests. No writable check: expired companies must be able to ask.
export function handleSubmitPlanRequest(request: Request, deps: PlanRequestDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("SETTINGS", "EDIT")(request, deps);
    const body = await readJson(request, submitBody);
    const addOns = [...new Set(body.addOns)];
    if (body.planCode === null && addOns.length === 0) throw new ApiError(400, "VALIDATION_FAILED");
    if (body.planCode === "TRIAL" || body.planCode === "ENTERPRISE") {
      throw new ApiError(409, "PLAN_NOT_PURCHASABLE", { planCode: body.planCode });
    }
    if ((await getSubscriptionState(deps, ctx.companyId)) === null) {
      throw new ApiError(402, "NO_SUBSCRIPTION", { upgrade: true });
    }

    const target = body.planCode === null ? null : await findPlan(deps, body.planCode);
    const views = await listAddOns(deps, ctx.companyId);
    for (const code of addOns) {
      const view = views.find((entry) => entry.code === code);
      if (view === undefined) throw new ApiError(404, "ADDON_NOT_FOUND");
      const included = target === null ? view.state === "INCLUDED" : target[FEATURE_PLAN_FLAG[ADDON_FEATURE[code]]];
      if (included) throw new ApiError(409, "INCLUDED_IN_PLAN", { addOn: code });
      if (view.state === "ACTIVE") throw new ApiError(409, "ALREADY_ACTIVE", { addOn: code });
    }

    const actor: Actor = { userId: ctx.userId, role: ctx.role, ...getRequestMeta(request) };
    const created = await deps.requests.create(
      { companyId: ctx.companyId, requestedById: ctx.userId, planCode: body.planCode, addOns, note: body.note },
      auditOf(actor, ctx.companyId, "PLAN_REQUEST_SUBMITTED", null, { planCode: body.planCode, addOns: addOns.join(",") }),
    );
    if (created === "already_pending") throw new ApiError(409, "PLAN_REQUEST_PENDING");
    return jsonResponse({ request: created }, 201);
  });
}

// GET /api/admin/plan-requests
export function handleListPendingRequests(request: Request, deps: PlanRequestDeps): Promise<Response> {
  return handle(async () => {
    await requireSuperadmin(request, deps);
    return jsonResponse({ items: await deps.requests.listPending() });
  });
}

// PATCH /api/admin/plan-requests/[id]
export function handleDecidePlanRequest(request: Request, id: string, deps: PlanRequestDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const { userId } = await requireSuperadmin(request, deps);
    const body = await readJson(request, decisionBody);
    const actor: Actor = { userId, role: "SUPERADMIN", ...getRequestMeta(request) };
    if (body.action === "approve") await approvePlanRequest(deps, id, actor);
    else await rejectPlanRequest(deps, id, actor, body.reason);
    return jsonResponse({ status: body.action === "approve" ? "APPROVED" : "REJECTED" });
  });
}
