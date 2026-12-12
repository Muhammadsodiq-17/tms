import type { PrismaClient } from "@prisma/client";
import type { MenuItemId, ResolvedGroup } from "@/lib/nav/menu";

export const TOUR_KEY = "first-run";
export const TOUR_STEPS = ["dashboard", "fleet", "clients", "orders", "documents", "company"] as const;
export type TourStep = (typeof TOUR_STEPS)[number];

const STEP_ITEMS: Record<TourStep, readonly MenuItemId[]> = {
  dashboard: ["dashboard"],
  fleet: ["vehicles", "drivers"],
  clients: ["clients"],
  orders: ["orders"],
  documents: ["documents"],
  company: ["company"],
};

/** step 0 is the welcome card; 1..6 are the guided steps. */
export interface TourState {
  step: number;
  finished: boolean;
}

export type TourUpdate = { action: "step"; step: number } | { action: "complete" } | { action: "dismiss" };

export async function getTour(db: PrismaClient, userId: string): Promise<TourState> {
  const row = await db.tourProgress.findUnique({ where: { userId_tourKey: { userId, tourKey: TOUR_KEY } } });
  if (row === null) return { step: 0, finished: false };
  return { step: row.lastStep, finished: row.completedAt !== null || row.dismissedAt !== null };
}

export async function saveTour(
  db: PrismaClient,
  owner: { companyId: string; userId: string },
  update: TourUpdate,
  now = new Date(),
): Promise<void> {
  const data =
    update.action === "step"
      ? { lastStep: update.step }
      : update.action === "complete"
        ? { lastStep: TOUR_STEPS.length, completedAt: now }
        : { dismissedAt: now };

  await db.tourProgress.upsert({
    where: { userId_tourKey: { userId: owner.userId, tourKey: TOUR_KEY } },
    create: { companyId: owner.companyId, userId: owner.userId, tourKey: TOUR_KEY, ...data },
    update: data,
  });
}

/** Links only to pages this user's menu already allows. */
export function tourLinks(groups: readonly ResolvedGroup[], labelOf: (id: MenuItemId) => string) {
  const open = groups.flatMap((group) => group.items).filter((item) => !item.locked);
  return TOUR_STEPS.map((step) =>
    open.filter((item) => STEP_ITEMS[step].includes(item.id)).map((item) => ({ href: item.href, label: labelOf(item.id) })),
  );
}