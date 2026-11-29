import { Prisma } from "@prisma/client";
import type { PrismaClient } from "@prisma/client";
import type { ActiveFilter, DeleteResult } from "@/server/domain/ports";
import { ApiError } from "@/server/http";
import type { AuditEntry } from "@/server/ports";
import type { ComplianceDeps, SubjectDocument } from "./ports";

type Repos = Pick<ComplianceDeps, "cargo" | "documentControl">;

const activeWhere = (status: ActiveFilter): { isActive?: boolean } =>
  status === "all" ? {} : { isActive: status === "active" };

function auditData(entry: AuditEntry): Prisma.AuditLogUncheckedCreateInput {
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

const categorySelect = {
  id: true,
  companyId: true,
  code: true,
  name: true,
  nameRu: true,
  nameEn: true,
  isUnrestricted: true,
  sortOrder: true,
  isActive: true,
} satisfies Prisma.CargoCategorySelect;

const isKnown = (error: unknown, codes: readonly string[]): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && codes.includes(error.code);

export function createComplianceRepos(prisma: PrismaClient): Repos {
  const cargo: Repos["cargo"] = {
    listCategories: (companyId, status) =>
      prisma.cargoCategory.findMany({
        where: { companyId, ...activeWhere(status) },
        select: categorySelect,
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      }),
    findCategory: (companyId, id) => prisma.cargoCategory.findFirst({ where: { id, companyId }, select: categorySelect }),
    async createCategory(companyId, input) {
      try {
        return await prisma.cargoCategory.create({ data: { companyId, ...input }, select: categorySelect });
      } catch (error) {
        if (isKnown(error, ["P2002"])) throw new ApiError(409, "CODE_IN_USE");
        throw error;
      }
    },
    async updateCategory(companyId, id, patch) {
      const result = await prisma.cargoCategory.updateMany({ where: { id, companyId }, data: patch });
      if (result.count === 0) return null;
      return prisma.cargoCategory.findFirst({ where: { id, companyId }, select: categorySelect });
    },
    async deleteCategory(companyId, id): Promise<DeleteResult> {
      try {
        const result = await prisma.cargoCategory.deleteMany({ where: { id, companyId } });
        return result.count === 0 ? "not_found" : "deleted";
      } catch (error) {
        if (isKnown(error, ["P2003", "P2014"])) return "in_use";
        throw error;
      }
    },
    async listRules(companyId) {
      const rows = await prisma.cargoVehicleRule.findMany({
        where: { companyId },
        select: { cargoCategoryId: true, vehicleKindId: true, allowed: true },
      });
      return rows.map((row) => ({ categoryId: row.cargoCategoryId, kindId: row.vehicleKindId, allowed: row.allowed }));
    },
    async carryFacts(companyId, categoryId, kindId) {
      const [category, kindCount, rule] = await Promise.all([
        prisma.cargoCategory.findFirst({ where: { id: categoryId, companyId }, select: { isUnrestricted: true, isActive: true } }),
        prisma.vehicleKind.count({ where: { id: kindId, companyId } }),
        prisma.cargoVehicleRule.findFirst({
          where: { companyId, cargoCategoryId: categoryId, vehicleKindId: kindId },
          select: { allowed: true },
        }),
      ]);
      return { category, kindExists: kindCount > 0, allowed: rule === null ? null : rule.allowed };
    },
    async saveRules(companyId, changes, audit) {
      const categoryIds = [...new Set(changes.map((change) => change.categoryId))];
      const kindIds = [...new Set(changes.map((change) => change.kindId))];
      await prisma.$transaction(async (tx) => {
        const [categories, kinds] = await Promise.all([
          tx.cargoCategory.count({ where: { companyId, id: { in: categoryIds } } }),
          tx.vehicleKind.count({ where: { companyId, id: { in: kindIds } } }),
        ]);
        if (categories !== categoryIds.length) throw new ApiError(404, "CATEGORY_NOT_FOUND");
        if (kinds !== kindIds.length) throw new ApiError(404, "KIND_NOT_FOUND");
        for (const change of changes) {
          await tx.cargoVehicleRule.upsert({
            where: { cargoCategoryId_vehicleKindId: { cargoCategoryId: change.categoryId, vehicleKindId: change.kindId } },
            update: { allowed: change.allowed },
            create: { companyId, cargoCategoryId: change.categoryId, vehicleKindId: change.kindId, allowed: change.allowed },
          });
        }
        await tx.auditLog.create({ data: auditData(audit) });
      });
    },
  };

  const documentControl: Repos["documentControl"] = {
    async getPolicy(companyId) {
      const row = await prisma.documentPolicy.findUnique({
        where: { companyId },
        select: { mode: true, warnDaysBeforeExpiry: true, requiredTypes: true },
      });
      return row === null ? null : { mode: row.mode, warnDaysBeforeExpiry: row.warnDaysBeforeExpiry, requiredTypes: row.requiredTypes };
    },
    async savePolicy(companyId, policy, audit) {
      const [row] = await prisma.$transaction([
        prisma.documentPolicy.upsert({
          where: { companyId },
          update: { mode: policy.mode, warnDaysBeforeExpiry: policy.warnDaysBeforeExpiry, requiredTypes: { set: policy.requiredTypes } },
          create: { companyId, mode: policy.mode, warnDaysBeforeExpiry: policy.warnDaysBeforeExpiry, requiredTypes: policy.requiredTypes },
        }),
        prisma.auditLog.create({ data: auditData(audit) }),
      ]);
      return { mode: row.mode, warnDaysBeforeExpiry: row.warnDaysBeforeExpiry, requiredTypes: row.requiredTypes };
    },
    async documentsFor(companyId, subject, ids) {
      const result = new Map<string, SubjectDocument[]>();
      if (ids.length === 0) return result;
      const where: Prisma.DocumentWhereInput =
        subject === "vehicle"
          ? { companyId, deletedAt: null, vehicleId: { in: [...ids] } }
          : { companyId, deletedAt: null, driverId: { in: [...ids] } };
      const rows = await prisma.document.findMany({
        where,
        select: { id: true, type: true, title: true, expiresAt: true, required: true, vehicleId: true, driverId: true },
      });
      for (const row of rows) {
        const ownerId = subject === "vehicle" ? row.vehicleId : row.driverId;
        if (ownerId === null) continue;
        const list = result.get(ownerId) ?? [];
        list.push({ id: row.id, type: row.type, title: row.title, expiresAt: row.expiresAt, required: row.required });
        result.set(ownerId, list);
      }
      return result;
    },
    async activeSubjects(companyId) {
      const [vehicles, drivers] = await Promise.all([
        prisma.vehicle.findMany({ where: { companyId, isActive: true }, select: { id: true, plate: true }, orderBy: { plate: "asc" } }),
        prisma.driver.findMany({
          where: { companyId, isActive: true },
          select: { id: true, fullName: true, licenseExpiresAt: true },
          orderBy: { fullName: "asc" },
        }),
      ]);
      return {
        vehicles: vehicles.map((vehicle) => ({ id: vehicle.id, label: vehicle.plate, licenseExpiresAt: null })),
        drivers: drivers.map((driver) => ({ id: driver.id, label: driver.fullName, licenseExpiresAt: driver.licenseExpiresAt })),
      };
    },
  };

  return { cargo, documentControl };
}