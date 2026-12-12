import type { PrismaClient } from "@prisma/client";
import { demoIds } from "./demo-data";

export const ONBOARDING_STEPS = ["vehicle", "driver", "client", "order"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

export interface OnboardingStatus {
  steps: Array<{ id: OnboardingStep; done: boolean }>;
  complete: boolean;
  hasDemo: boolean;
}

/** Steps come from real records only; demo records never count. */
export async function getOnboardingStatus(db: PrismaClient, companyId: string): Promise<OnboardingStatus> {
  const ids = demoIds(companyId);
  const [vehicle, driver, client, order, demo] = await Promise.all([
    db.vehicle.count({ where: { companyId, id: { not: ids.vehicle } } }),
    db.driver.count({ where: { companyId, id: { not: ids.driver } } }),
    db.client.count({ where: { companyId, id: { not: ids.client } } }),
    db.order.count({ where: { companyId, id: { not: ids.order } } }),
    db.client.count({ where: { companyId, id: ids.client } }),
  ]);
  const counts: Record<OnboardingStep, number> = { vehicle, driver, client, order };
  const steps = ONBOARDING_STEPS.map((id) => ({ id, done: counts[id] > 0 }));
  return { steps, complete: steps.every((step) => step.done), hasDemo: demo > 0 };
}