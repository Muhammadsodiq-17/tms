import type { PrismaClient } from "@prisma/client";
import { ApiError } from "@/server/http";
import { createPrismaAddOnRepo, type AddOnDb } from "./prisma-addon-repo";
import { createPrismaBillingRepo } from "./prisma-billing-repo";
import type { PlanRequestRepo } from "./requests";

const select = {
  id: true,
  companyId: true,
  planCode: true,
  addOns: true,
  note: true,
  status: true,
  decisionReason: true,
  createdAt: true,
  decidedAt: true,
} as const;

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "code" in error && error.code === "P2002";

export function createPrismaPlanRequestRepo(db: PrismaClient): PlanRequestRepo {
  return {
    async create(input, audit) {
      try {
        return await db.$transaction(async (tx) => {
          const row = await tx.planChangeRequest.create({ data: { ...input, openKey: input.companyId }, select });
          await tx.auditLog.create({ data: { ...audit, entityId: row.id } });
          return row;
        });
      } catch (error) {
        if (isUniqueViolation(error)) return "already_pending";
        throw error;
      }
    },

    latest(companyId) {
      return db.planChangeRequest.findFirst({ where: { companyId }, orderBy: { createdAt: "desc" }, select });
    },

    find(id) {
      return db.planChangeRequest.findUnique({ where: { id }, select });
    },

    async listPending() {
      const rows = await db.planChangeRequest.findMany({
        where: { status: "PENDING" },
        orderBy: { createdAt: "asc" },
        select: {
          ...select,
          company: { select: { name: true, subscription: { select: { plan: { select: { code: true } } } } } },
        },
      });
      return rows.map(({ company, ...row }) => ({
        ...row,
        companyName: company.name,
        currentPlanCode: company.subscription?.plan.code ?? null,
      }));
    },

    approve(id, decision, audit) {
      return db.$transaction(async (tx) => {
        // Claim first: a second approval finds nothing to claim. Any later throw rolls the claim back.
        const claimed = await tx.planChangeRequest.updateMany({
          where: { id, status: "PENDING" },
          data: { status: "APPROVED", openKey: null, decidedById: decision.decidedById, decidedAt: decision.now },
        });
        if (claimed.count === 0) return "not_pending" as const;
        const request = await tx.planChangeRequest.findUniqueOrThrow({ where: { id }, select });

        if (request.planCode !== null) {
          const result = await createPrismaBillingRepo(tx).activatePlan(
            request.companyId,
            request.planCode,
            decision.now,
            decision.periodDays,
          );
          if (result === "no_subscription") throw new ApiError(402, "NO_SUBSCRIPTION");
          if (result === "plan_not_found") throw new ApiError(404, "PLAN_NOT_FOUND");
        }

        // The add-on repo opens its own transaction; hand it the one that is already open.
        const addOnRepo = createPrismaAddOnRepo({
          addOn: tx.addOn,
          addOnLead: tx.addOnLead,
          subscription: tx.subscription,
          subscriptionAddOn: tx.subscriptionAddOn,
          $transaction: (run: (client: typeof tx) => unknown) => run(tx),
        } as unknown as AddOnDb);
        for (const code of request.addOns) {
          if ((await addOnRepo.activate(request.companyId, code, decision.now)) === "no_subscription") {
            throw new ApiError(402, "NO_SUBSCRIPTION");
          }
        }

        await tx.auditLog.create({ data: audit });
        return "approved" as const;
      });
    },

    reject(id, decision, audit) {
      return db.$transaction(async (tx) => {
        const claimed = await tx.planChangeRequest.updateMany({
          where: { id, status: "PENDING" },
          data: {
            status: "REJECTED",
            openKey: null,
            decidedById: decision.decidedById,
            decidedAt: decision.now,
            decisionReason: decision.reason,
          },
        });
        if (claimed.count === 0) return "not_pending" as const;
        await tx.auditLog.create({ data: audit });
        return "rejected" as const;
      });
    },
  };
}
