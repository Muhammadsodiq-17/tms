import { DocumentMode } from "@prisma/client";
import type { DocumentType } from "@prisma/client";
import { z } from "zod";
import { DEFAULT_DOCUMENT_POLICY } from "@/lib/defaults";
import type { Actor, ComplianceDeps, PolicyRecord, SubjectKind } from "@/server/compliance/ports";
import { hasKeys } from "@/server/domain/fields";
import { zEnum } from "@/server/http";

export type IssueCode = "MISSING" | "EXPIRED" | "NO_EXPIRY" | "EXPIRES_BEFORE_TRIP_END" | "EXPIRING_SOON";
export type Severity = "block" | "warn";

/** Document types that can belong to a driver or a vehicle, so they can be required for an assignment. */
export const SUBJECT_TYPES: Readonly<Record<SubjectKind, readonly DocumentType[]>> = {
  vehicle: ["VEHICLE_REGISTRATION", "INSURANCE"],
  driver: ["DRIVER_LICENSE"],
};
export const REQUIRABLE_TYPES: readonly DocumentType[] = [...SUBJECT_TYPES.driver, ...SUBJECT_TYPES.vehicle];

/**
 * WARN_ONLY      every issue is a warning, nothing is ever blocked.
 * BLOCK_EXPIRED  only EXPIRED blocks.
 * STRICT         EXPIRED, MISSING, NO_EXPIRY and EXPIRES_BEFORE_TRIP_END block.
 * EXPIRING_SOON is a warning in every mode.
 */
export function severityFor(mode: DocumentMode, code: IssueCode): Severity {
  if (mode === "WARN_ONLY") return "warn";
  if (code === "EXPIRED") return "block";
  if (mode === "STRICT" && (code === "MISSING" || code === "NO_EXPIRY" || code === "EXPIRES_BEFORE_TRIP_END")) {
    return "block";
  }
  return "warn";
}

export async function loadPolicy(deps: Pick<ComplianceDeps, "documentControl">, companyId: string): Promise<PolicyRecord> {
  const stored = await deps.documentControl.getPolicy(companyId);
  if (stored !== null) return stored;
  return {
    mode: DEFAULT_DOCUMENT_POLICY.mode,
    warnDaysBeforeExpiry: DEFAULT_DOCUMENT_POLICY.warnDaysBeforeExpiry,
    requiredTypes: [...DEFAULT_DOCUMENT_POLICY.requiredTypes],
  };
}

export const updatePolicySchema = z
  .object({
    mode: zEnum(Object.values(DocumentMode)).optional(),
    warnDaysBeforeExpiry: z.number().int().min(0).max(365).optional(),
    requiredTypes: z.array(zEnum(REQUIRABLE_TYPES)).max(REQUIRABLE_TYPES.length).optional(),
  })
  .strict()
  .refine(hasKeys, { message: "EMPTY_PATCH" });

export type UpdatePolicyBody = z.infer<typeof updatePolicySchema>;

const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((value, index) => value === b[index]);

export async function updatePolicy(deps: ComplianceDeps, actor: Actor, patch: UpdatePolicyBody): Promise<PolicyRecord> {
  const before = await loadPolicy(deps, actor.companyId);
  const requested = patch.requiredTypes;
  const next: PolicyRecord = {
    mode: patch.mode ?? before.mode,
    warnDaysBeforeExpiry: patch.warnDaysBeforeExpiry ?? before.warnDaysBeforeExpiry,
    requiredTypes: requested === undefined ? before.requiredTypes : REQUIRABLE_TYPES.filter((type) => requested.includes(type)),
  };
  if (
    next.mode === before.mode &&
    next.warnDaysBeforeExpiry === before.warnDaysBeforeExpiry &&
    sameList(next.requiredTypes, before.requiredTypes)
  ) {
    return before;
  }
  return deps.documentControl.savePolicy(actor.companyId, next, {
    companyId: actor.companyId,
    actorId: actor.userId,
    actorRole: actor.role,
    action: "documents.policy.update",
    entityType: "DocumentPolicy",
    entityId: null,
    before: { mode: before.mode, warnDaysBeforeExpiry: before.warnDaysBeforeExpiry, requiredTypes: [...before.requiredTypes] },
    after: { mode: next.mode, warnDaysBeforeExpiry: next.warnDaysBeforeExpiry, requiredTypes: [...next.requiredTypes] },
    ip: actor.ip,
    userAgent: actor.userAgent,
  });
}