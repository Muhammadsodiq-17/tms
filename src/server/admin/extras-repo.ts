import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getAdminDeps } from "./deps";
import type { ExtrasDeps, ExtrasRepo } from "./extras";

function createExtrasRepo(db: PrismaClient): ExtrasRepo {
  const live = () => ({ OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] });
  return {
    async addOns(companyId) {
      const company = await db.company.findFirst({
        where: { id: companyId, deletedAt: null },
        select: { subscriptionAddOns: { where: live(), select: { addOn: { select: { code: true } } } } },
      });
      return company === null ? null : company.subscriptionAddOns.map((row) => row.addOn.code);
    },
    async setAddOn(companyId, code, active, audit) {
      return db.$transaction(async (tx) => {
        const subscription = await tx.subscription.findUnique({ where: { companyId }, select: { id: true } });
        if (subscription === null) return "NO_SUBSCRIPTION" as const;
        const addOn = await tx.addOn.findUnique({ where: { code }, select: { id: true, isActive: true } });
        if (addOn === null || (active && !addOn.isActive)) return "UNKNOWN_ADDON" as const;
        const key = { subscriptionId: subscription.id, addOnId: addOn.id };
        if (active) {
          await tx.subscriptionAddOn.upsert({
            where: { subscriptionId_addOnId: key },
            create: { ...key, companyId },
            update: { activatedAt: new Date(), expiresAt: null },
          });
        } else {
          const changed = await tx.subscriptionAddOn.updateMany({
            where: { ...key, companyId, ...live() },
            data: { expiresAt: new Date() },
          });
          if (changed.count === 0) return "NO_CHANGE" as const;
        }
        await tx.auditLog.create({ data: audit });
        return "OK" as const;
      });
    },
    async leads({ status, skip, take }) {
      const where = status === undefined ? {} : { status };
      const [rows, total] = await db.$transaction([
        db.addOnLead.findMany({
          where, skip, take,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: {
            id: true, companyId: true, kind: true, addOnCode: true, contactName: true, contactPhone: true,
            note: true, status: true, createdAt: true, company: { select: { name: true } },
          },
        }),
        db.addOnLead.count({ where }),
      ]);
      return { items: rows.map(({ company, ...row }) => ({ ...row, companyName: company.name })), total };
    },
    async setLeadStatus(id, status, audit) {
      return db.$transaction(async (tx) => {
        const lead = await tx.addOnLead.findUnique({ where: { id }, select: { companyId: true, status: true } });
        if (lead === null) return false;
        await tx.addOnLead.update({ where: { id }, data: { status } });
        await tx.auditLog.create({ data: { ...audit, companyId: lead.companyId, before: { status: lead.status } } });
        return true;
      });
    },
  };
}

export function getExtrasDeps(): ExtrasDeps {
  const base = getAdminDeps();
  return {
    sessions: base.sessions,
    users: base.users,
    admin: base.admin,
    extras: createExtrasRepo(prisma),
    get appUrl() {
      return base.appUrl;
    },
  };
}