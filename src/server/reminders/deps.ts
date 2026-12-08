import { prisma } from "@/lib/prisma";
import { getOrdersDeps } from "@/server/orders/deps";
import type { RemindersDeps } from "./handlers";
import { createPrismaRemindersRepo } from "./prisma-repo";

let cached: RemindersDeps | undefined;

export function getRemindersDeps(): RemindersDeps {
  if (cached !== undefined) return cached;
  const base = getOrdersDeps();
  cached = {
    sessions: base.sessions,
    users: base.users,
    engine: base.engine,
    now: base.now,
    repo: createPrismaRemindersRepo(prisma),
  };
  return cached;
}