import type { Prisma, PrismaClient } from "@prisma/client";
import type { AdminCompany, AdminRepo } from "./ports";

const select = {
  id: true,
  name: true,
  isActive: true,
  createdAt: true,
  subscription: { select: { status: true, currentPeriodEnd: true, plan: { select: { code: true } } } },
  _count: { select: { users: true, vehicles: true } },
} satisfies Prisma.CompanySelect;

function toAdminCompany(row: Prisma.CompanyGetPayload<{ select: typeof select }>): AdminCompany {
  return {
    id: row.id,
    name: row.name,
    isActive: row.isActive,
    createdAt: row.createdAt,
    planCode: row.subscription?.plan.code ?? null,
    subscriptionStatus: row.subscription?.status ?? null,
    currentPeriodEnd: row.subscription?.currentPeriodEnd ?? null,
    userCount: row._count.users,
    vehicleCount: row._count.vehicles,
  };
}

export function createPrismaAdminRepo(prisma: PrismaClient): AdminRepo {
  return {
    async list({ q, skip, take }) {
      const where: Prisma.CompanyWhereInput = {
        deletedAt: null,
        ...(q === "" ? {} : { name: { contains: q, mode: "insensitive" } }),
      };
      const [rows, total] = await prisma.$transaction([
        prisma.company.findMany({ where, select, skip, take, orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
        prisma.company.count({ where }),
      ]);
      return { items: rows.map(toAdminCompany), total };
    },
    async find(id) {
      const row = await prisma.company.findFirst({ where: { id, deletedAt: null }, select });
      return row === null ? null : toAdminCompany(row);
    },
    async setActive(id, active, audit) {
      return prisma.$transaction(async (tx) => {
        const changed = await tx.company.updateMany({
          where: { id, deletedAt: null, isActive: !active },
          data: { isActive: active },
        });
        if (changed.count === 0) return false;
        await tx.auditLog.create({ data: audit });
        return true;
      });
    },
    async changePlan(id, planCode, audit) {
      return prisma.$transaction(async (tx) => {
        const plan = await tx.plan.findFirst({ where: { code: planCode, isActive: true }, select: { id: true } });
        if (plan === null) return "UNKNOWN_PLAN" as const;
        const current = await tx.subscription.findUnique({
          where: { companyId: id },
          select: { plan: { select: { code: true } } },
        });
        if (current === null) return "NO_SUBSCRIPTION" as const;
        await tx.subscription.update({ where: { companyId: id }, data: { planId: plan.id } });
        await tx.auditLog.create({ data: { ...audit, before: { planCode: current.plan.code } } });
        return "OK" as const;
      });
    },
  };
}