import { prisma } from "@/lib/prisma";
import { getBillingDeps } from "./billing-deps";
import { createPrismaPlanRequestRepo } from "./prisma-request-repo";
import type { PlanRequestDeps } from "./requests";

export function getPlanRequestDeps(): PlanRequestDeps {
  const base = getBillingDeps();
  return {
    ...base,
    get appUrl() {
      return base.appUrl;
    },
    requests: createPrismaPlanRequestRepo(prisma),
    async notify(event) {
      const { notifyEvent } = await import("@/server/notifications/deps");
      await notifyEvent(event);
    },
  };
}
