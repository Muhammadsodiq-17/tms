import { prisma } from "@/lib/prisma";
import { getDeps } from "@/server/deps";
import type { AdminDeps } from "./ports";
import { createPrismaAdminRepo } from "./prisma-repos";

export function getAdminDeps(): AdminDeps {
  const app = getDeps();
  return {
    sessions: app.sessions,
    users: app.users,
    admin: createPrismaAdminRepo(prisma),
    get appUrl() {
      return app.appUrl;
    },
  };
}