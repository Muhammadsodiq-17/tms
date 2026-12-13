import type { Role } from "@prisma/client";

/** Written in the same transaction as the change. Packet B builds log.ts on this shape. */
export interface AuditRecord {
  companyId: string | null;
  actorId: string;
  actorRole: Role;
  action: string;
  entityType: string;
  entityId: string | null;
  before?: Record<string, string | boolean | null>;
  after?: Record<string, string | boolean | null>;
  ip: string | null;
  userAgent: string | null;
}