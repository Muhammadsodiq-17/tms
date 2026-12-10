import type { LeadStatus, PrismaClient } from "@prisma/client";
import type { ActivateResult, AddOnRepo, DeactivateResult } from "./addons";

export type AddOnDb = Pick<PrismaClient, "addOn" | "addOnLead" | "subscription" | "subscriptionAddOn" | "$transaction">;

const OPEN_LEAD_STATUSES: LeadStatus[] = ["NEW", "CONTACTED"];

export function createPrismaAddOnRepo(db: AddOnDb): AddOnRepo {
  return {
    async listCatalog() {
      return db.addOn.findMany({
        where: { isActive: true },
        orderBy: [{ createdAt: "asc" }, { code: "asc" }],
        select: { code: true, name: true, monthlyPriceMinor: true, currency: true },
      });
    },

    async openLeadCodes(companyId) {
      const rows = await db.addOnLead.findMany({
        where: { companyId, kind: "ADDON", status: { in: OPEN_LEAD_STATUSES } },
        select: { addOnCode: true },
      });
      return rows.flatMap((row) => (row.addOnCode === null ? [] : [row.addOnCode]));
    },

    async createLead(companyId, lead) {
      return db.addOnLead.create({
        data: {
          companyId,
          kind: lead.kind,
          addOnCode: lead.addOnCode,
          requestedById: lead.requestedById,
          contactName: lead.contactName,
          contactPhone: lead.contactPhone,
          note: lead.note,
        },
        select: {
          id: true,
          kind: true,
          addOnCode: true,
          status: true,
          contactName: true,
          contactPhone: true,
          note: true,
          createdAt: true,
        },
      });
    },

    async activate(companyId, code, now) {
      return db.$transaction(async (tx): Promise<ActivateResult> => {
        const subscription = await tx.subscription.findUnique({ where: { companyId }, select: { id: true } });
        if (subscription === null) return "no_subscription";

        const addOn = await tx.addOn.findFirst({ where: { code, isActive: true }, select: { id: true } });
        if (addOn === null) throw new Error("add-on is not in the catalogue");

        const existing = await tx.subscriptionAddOn.findFirst({
          where: { companyId, subscriptionId: subscription.id, addOnId: addOn.id },
          select: { expiresAt: true },
        });
        if (existing !== null && (existing.expiresAt === null || existing.expiresAt.getTime() > now.getTime())) {
          return "already_active";
        }

        await tx.subscriptionAddOn.upsert({
          where: { subscriptionId_addOnId: { subscriptionId: subscription.id, addOnId: addOn.id } },
          create: {
            companyId,
            subscriptionId: subscription.id,
            addOnId: addOn.id,
            activatedAt: now,
            expiresAt: null,
          },
          update: { activatedAt: now, expiresAt: null },
        });
        await tx.addOnLead.updateMany({
          where: { companyId, kind: "ADDON", addOnCode: code, status: { in: OPEN_LEAD_STATUSES } },
          data: { status: "CLOSED" },
        });
        return "activated";
      });
    },

    async deactivate(companyId, code, now): Promise<DeactivateResult> {
      const subscription = await db.subscription.findUnique({ where: { companyId }, select: { id: true } });
      if (subscription === null) return "no_subscription";
      const result = await db.subscriptionAddOn.updateMany({
        where: {
          companyId,
          subscriptionId: subscription.id,
          addOn: { code },
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        data: { expiresAt: now },
      });
      return result.count > 0 ? "deactivated" : "not_active";
    },
  };
}