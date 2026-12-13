import { prisma } from "@/lib/prisma";
import { createPrismaAuditReader, listAudit } from "@/server/audit/read";
import { getDeps } from "@/server/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  const app = getDeps();
  return listAudit(request, { sessions: app.sessions, users: app.users, reader: createPrismaAuditReader(prisma) });
}