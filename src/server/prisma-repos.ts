import { Prisma } from "@prisma/client";
import type { PrismaClient } from "@prisma/client";
import { fromDbLocale, toDbLocale } from "@/lib/i18n/locales";
import { ApiError } from "@/server/http";
import { buildProvisioning } from "@/server/company/provision";
import type { AppDeps, AuditEntry } from "@/server/ports";
import type { UserRecord } from "@/server/ports";

const userSelect = {
  id: true,
  companyId: true,
  role: true,
  status: true,
  fullName: true,
  phone: true,
  email: true,
  locale: true,
  inviteExpiresAt: true,
  company: { select: { isActive: true } },
} satisfies Prisma.UserSelect;

type UserRow = Prisma.UserGetPayload<{ select: typeof userSelect }>;

function toRecord(row: UserRow): UserRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    role: row.role,
    status: row.company?.isActive === false ? "BLOCKED" : row.status,
    fullName: row.fullName,
    phone: row.phone,
    email: row.email,
    locale: fromDbLocale(row.locale),
    inviteExpiresAt: row.inviteExpiresAt,
  };
}

function rethrowUnique(error: unknown, code: string): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    throw new ApiError(409, code);
  }
  throw error;
}

function toAuditData(entry: AuditEntry): Prisma.AuditLogUncheckedCreateInput {
  return {
    companyId: entry.companyId,
    actorId: entry.actorId,
    actorRole: entry.actorRole,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    before: entry.before,
    after: entry.after,
    ip: entry.ip,
    userAgent: entry.userAgent,
  };
}

export function createPrismaRepos(
  prisma: PrismaClient,
): Pick<AppDeps, "users" | "companies" | "permissions" | "audit"> {
  const users: AppDeps["users"] = {
    async findById(id) {
      const row = await prisma.user.findUnique({ where: { id }, select: userSelect });
      return row === null ? null : toRecord(row);
    },
    async findByPhone(phone) {
      const row = await prisma.user.findUnique({ where: { phone }, select: userSelect });
      return row === null ? null : toRecord(row);
    },
    async findByEmail(email) {
      const row = await prisma.user.findUnique({ where: { email }, select: userSelect });
      return row === null ? null : toRecord(row);
    },
    async findByInviteTokenHash(tokenHash) {
      const row = await prisma.user.findUnique({ where: { inviteTokenHash: tokenHash }, select: userSelect });
      return row === null ? null : toRecord(row);
    },
    async listByCompany(companyId) {
      const rows = await prisma.user.findMany({ where: { companyId }, select: userSelect, orderBy: { createdAt: "asc" } });
      return rows.map(toRecord);
    },
    async createInvite(input) {
      try {
        const row = await prisma.user.create({
          data: {
            companyId: input.companyId,
            role: input.role,
            status: "PENDING",
            fullName: input.fullName,
            phone: input.phone,
            email: input.email,
            inviteVia: input.via,
            inviteTokenHash: input.tokenHash,
            inviteExpiresAt: input.expiresAt,
            invitedById: input.invitedById,
          },
          select: userSelect,
        });
        return toRecord(row);
      } catch (error) {
        return rethrowUnique(error, input.phone === null ? "EMAIL_IN_USE" : "PHONE_IN_USE");
      }
    },
    async refreshInvite(companyId, userId, input) {
      const result = await prisma.user.updateMany({
        where: { id: userId, companyId, status: "PENDING" },
        data: {
          role: input.role,
          fullName: input.fullName,
          inviteTokenHash: input.tokenHash,
          inviteExpiresAt: input.expiresAt,
          invitedById: input.invitedById,
        },
      });
      if (result.count === 0) throw new ApiError(409, "INVITE_NOT_REFRESHABLE");
      const row = await prisma.user.findUnique({ where: { id: userId }, select: userSelect });
      if (row === null) throw new ApiError(409, "INVITE_NOT_REFRESHABLE");
      return toRecord(row);
    },
    async completeLogin(userId, options) {
      try {
        const result = await prisma.user.updateMany({
          where: { id: userId, status: { in: ["PENDING", "ACTIVE"] } },
          data: {
            status: "ACTIVE",
            phoneVerifiedAt: options.now,
            lastLoginAt: options.now,
            inviteTokenHash: null,
            inviteExpiresAt: null,
            ...(options.phone === undefined ? {} : { phone: options.phone }),
          },
        });
        if (result.count === 0) throw new ApiError(403, "USER_BLOCKED");
      } catch (error) {
        if (error instanceof ApiError) throw error;
        return rethrowUnique(error, "PHONE_IN_USE");
      }
      const row = await prisma.user.findUnique({ where: { id: userId }, select: userSelect });
      if (row === null) throw new ApiError(401, "UNAUTHENTICATED");
      return toRecord(row);
    },
    async setLocale(userId, locale) {
      await prisma.user.update({ where: { id: userId }, data: { locale: toDbLocale(locale) } });
    },
  };

  const companies: AppDeps["companies"] = {
    async createWithOwner(input) {
      try {
        return await prisma.$transaction(async (tx) => {
          const plan = await tx.plan.findUnique({ where: { code: "TRIAL" } });
          if (plan === null) throw new Error("TRIAL plan is missing: run npm run db:seed");

          const company = await tx.company.create({
            data: { name: input.companyName, defaultLocale: toDbLocale(input.locale), baseCurrency: "UZS" },
            select: { id: true, name: true },
          });
          const owner = await tx.user.create({
            data: {
              companyId: company.id,
              role: "OWNER",
              status: "ACTIVE",
              fullName: input.fullName,
              phone: input.phone,
              locale: toDbLocale(input.locale),
              phoneVerifiedAt: input.now,
              lastLoginAt: input.now,
            },
            select: userSelect,
          });

          const setup = buildProvisioning({
            companyId: company.id,
            ownerId: owner.id,
            now: input.now,
            trialDays: plan.trialDays,
          });

          await tx.subscription.create({
            data: {
              companyId: company.id,
              planId: plan.id,
              status: "TRIAL",
              trialEndsAt: setup.trial.endsAt,
              currentPeriodStart: setup.trial.startsAt,
              currentPeriodEnd: setup.trial.endsAt,
            },
          });
          await tx.onboardingProgress.create({
            data: {
              companyId: company.id,
              completedSteps: setup.onboarding.completedSteps,
              currentStep: setup.onboarding.currentStep,
            },
          });
          await tx.rolePermission.createMany({ data: setup.permissionRows });
          await tx.documentPolicy.create({ data: { companyId: company.id, ...setup.documentPolicy } });
          await tx.notificationPreference.createMany({ data: setup.ownerNotificationPreferences });

          const kindIds = new Map<string, string>();
          for (const kind of setup.vehicleKinds) {
            const row = await tx.vehicleKind.create({
              data: {
                companyId: company.id,
                code: kind.code,
                name: kind.name,
                nameRu: kind.nameRu,
                nameEn: kind.nameEn,
                sortOrder: kind.sortOrder,
              },
              select: { id: true },
            });
            kindIds.set(kind.code, row.id);
          }
          const categoryIds = new Map<string, string>();
          for (const category of setup.cargoCategories) {
            const row = await tx.cargoCategory.create({
              data: {
                companyId: company.id,
                code: category.code,
                name: category.name,
                nameRu: category.nameRu,
                nameEn: category.nameEn,
                isUnrestricted: category.isUnrestricted,
                sortOrder: category.sortOrder,
              },
              select: { id: true },
            });
            categoryIds.set(category.code, row.id);
          }
          await tx.cargoVehicleRule.createMany({
            data: setup.cargoRules.map((rule) => {
              const cargoCategoryId = categoryIds.get(rule.categoryCode);
              const vehicleKindId = kindIds.get(rule.kindCode);
              if (cargoCategoryId === undefined || vehicleKindId === undefined) {
                throw new Error("Provisioning rule references an unknown code");
              }
              return { companyId: company.id, cargoCategoryId, vehicleKindId, allowed: rule.allowed };
            }),
          });

          return { company, user: toRecord(owner) };
        });
      } catch (error) {
        return rethrowUnique(error, "PHONE_IN_USE");
      }
    },
    async findById(companyId) {
      return prisma.company.findUnique({
        where: { id: companyId },
        select: { id: true, name: true, baseCurrency: true },
      });
    },
  };

  const permissions: AppDeps["permissions"] = {
    async listByCompany(companyId) {
      return prisma.rolePermission.findMany({
        where: { companyId },
        select: { role: true, area: true, action: true, allowed: true },
      });
    },
    async applyChanges(companyId, changes, audit) {
      await prisma.$transaction([
        ...changes.map((change) =>
          prisma.rolePermission.upsert({
            where: {
              companyId_role_area_action: {
                companyId,
                role: change.role,
                area: change.area,
                action: change.action,
              },
            },
            update: { allowed: change.allowed },
            create: {
              companyId,
              role: change.role,
              area: change.area,
              action: change.action,
              allowed: change.allowed,
            },
          }),
        ),
        prisma.auditLog.create({ data: toAuditData(audit) }),
      ]);
    },
  };

  const audit: AppDeps["audit"] = {
    async write(entry) {
      await prisma.auditLog.create({ data: toAuditData(entry) });
    },
  };

  return { users, companies, permissions, audit };
}