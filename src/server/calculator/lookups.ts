import type { PrismaClient } from "@prisma/client";

export interface CargoCategoryOption {
  id: string;
  name: string;
  nameRu: string | null;
  nameEn: string | null;
  isActive: boolean;
}

/** Read-only list for the calculator pickers. Every call is limited to one company. */
export interface CargoCategoryLookup {
  list(companyId: string): Promise<CargoCategoryOption[]>;
}

export function createPrismaCargoCategoryLookup(db: PrismaClient): CargoCategoryLookup {
  return {
    async list(companyId) {
      return db.cargoCategory.findMany({
        where: { companyId },
        select: { id: true, name: true, nameRu: true, nameEn: true, isActive: true },
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }, { id: "asc" }],
      });
    },
  };
}