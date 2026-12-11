import { prisma } from "@/lib/prisma";
import { getDomainDeps } from "@/server/domain/deps";
import type { FuelHandlerDeps } from "@/server/fuel/handlers";
import { createPrismaFuelRepo } from "@/server/fuel/prisma-repos";
import type { InventoryDeps } from "@/server/inventory/ports";
import { createPrismaInventoryRepo } from "@/server/inventory/prisma-repos";
import type { MaintenanceHandlerDeps } from "@/server/maintenance/handlers";
import { createPrismaMaintenanceRepo } from "@/server/maintenance/prisma-repos";
import { getEntitlementDeps, hasFeature } from "@/server/plans/deps";

export type FleetDeps = FuelHandlerDeps & MaintenanceHandlerDeps & InventoryDeps;

let cached: FleetDeps | undefined;

/** Composition root for fuel, maintenance and inventory. */
export function getFleetDeps(): FleetDeps {
  if (cached !== undefined) return cached;
  cached = {
    ...getDomainDeps(),
    entitlements: getEntitlementDeps().entitlements,
    fuel: createPrismaFuelRepo(prisma),
    maintenance: createPrismaMaintenanceRepo(prisma),
    inventory: createPrismaInventoryRepo(prisma),
    hasFeature,
  };
  return cached;
}