import type { Prisma, Role } from "@prisma/client";
import { getRequestMeta } from "@/server/http";

export interface AuditInput {
  companyId: string | null;
  actorId: string;
  actorRole: Role | null;
  action: string;
  entityType: string;
  entityId: string | null;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}

const SECRET_KEY = /password|secret|token|hash|otp|api_?key|authorization|cookie/i;
const SECRET_TEXT = /[A-Za-z0-9_-]{32,}/g;

export function redact(value: unknown): unknown {
  if (typeof value === "string") return value.replace(SECRET_TEXT, "[redacted]");
  if (Array.isArray(value)) return value.map(redact);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => !SECRET_KEY.test(key)).map(([key, item]) => [key, redact(item)]),
  );
}

/** Uses deps.audit when present, else Prisma (never in unit tests). A failed write does not fail the request. */
export async function recordAudit(request: Request, deps: object, input: AuditInput): Promise<void> {
  const entry = { ...input, before: redact(input.before), after: redact(input.after), ...getRequestMeta(request) };
  try {
    const injected = (deps as { audit?: { write(value: unknown): Promise<unknown> } }).audit;
    if (injected !== undefined) await injected.write(entry);
    else if (process.env.NODE_ENV !== "test") {
      const { prisma } = await import("@/lib/prisma");
      await prisma.auditLog.create({ data: entry as Prisma.AuditLogUncheckedCreateInput });
    }
  } catch (error) {
    console.error("[audit] write failed:", error instanceof Error ? error.message : "unknown");
  }
}