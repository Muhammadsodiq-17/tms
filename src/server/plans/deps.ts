import { prisma } from "@/lib/prisma";
import { hasFeature as hasFeatureWith } from "./entitlements";
import type { EntitlementDeps, Feature } from "./ports";
import { createPrismaEntitlementRepo } from "./prisma-repos";

let cached: EntitlementDeps | undefined;

/** Composition root of the plans module. Nothing touches the database until the first call. */
export function getEntitlementDeps(): EntitlementDeps {
  if (cached !== undefined) return cached;
  cached = {
    entitlements: createPrismaEntitlementRepo(prisma),
    now: () => new Date(),
  };
  return cached;
}

/** The gate every gated module calls: `hasFeature(companyId, "gps")`. companyId comes from the session or a verified key. */
export function hasFeature(companyId: string, feature: Feature): Promise<boolean> {
  return hasFeatureWith(getEntitlementDeps(), companyId, feature);
}
