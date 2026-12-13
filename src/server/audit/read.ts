import type { PrismaClient, Role } from "@prisma/client";
import { z } from "zod";
import { requireOwner, type GuardDeps } from "@/server/auth/guards";
import { handle, jsonResponse } from "@/server/http";
import { redact } from "./log";

export interface AuditRow {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorId: string | null;
  actorRole: Role | null;
  before: unknown;
  after: unknown;
  ip: string | null;
  userAgent: string | null;
  createdAt: Date;
}

export interface AuditReader {
  list(companyId: string, skip: number, take: number): Promise<{ items: AuditRow[]; total: number }>;
}

export type AuditReadDeps = Pick<GuardDeps, "sessions" | "users"> & { readonly reader: AuditReader };

const query = z.object({ page: z.coerce.number().int().min(1).max(10_000).default(1) });

export function listAudit(request: Request, deps: AuditReadDeps): Promise<Response> {
  return handle(async () => {
    const { companyId } = await requireOwner(request, deps);
    const { page } = query.parse(Object.fromEntries(new URL(request.url).searchParams));
    const { items, total } = await deps.reader.list(companyId, (page - 1) * 50, 50);
    return jsonResponse({
      page,
      total,
      items: items.map((row) => ({
        ...row,
        before: redact(row.before),
        after: redact(row.after),
        // Platform staff identity and network data are not shown to the company.
        ...(row.actorRole === "SUPERADMIN" ? { actorId: null, ip: null, userAgent: null } : {}),
      })),
    });
  });
}

export function createPrismaAuditReader(db: PrismaClient): AuditReader {
  return {
    async list(companyId, skip, take) {
      const where = { companyId };
      const [items, total] = await db.$transaction([
        db.auditLog.findMany({
          where, skip, take,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: {
            id: true, action: true, entityType: true, entityId: true, actorId: true, actorRole: true,
            before: true, after: true, ip: true, userAgent: true, createdAt: true,
          },
        }),
        db.auditLog.count({ where }),
      ]);
      return { items, total };
    },
  };
}