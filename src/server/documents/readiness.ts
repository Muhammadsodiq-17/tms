import type { DocumentMode, DocumentType } from "@prisma/client";
import type { ComplianceDeps, SubjectDocument, SubjectKind, SubjectRef } from "@/server/compliance/ports";
import { ApiError } from "@/server/http";
import { SUBJECT_TYPES, loadPolicy, severityFor, type IssueCode, type Severity } from "./policy";

const DAY_MS = 86_400_000;
const dayStart = (date: Date): number => Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());

export interface TripWindow {
  start: Date;
  end: Date;
}

export interface RawIssue {
  code: IssueCode;
  documentType: DocumentType;
  documentId: string | null;
  title: string | null;
  expiresAt: Date | null;
}

export interface ReadinessIssue {
  code: IssueCode;
  severity: Severity;
  documentType: DocumentType;
  documentId: string | null;
  title: string | null;
  /** "YYYY-MM-DD" */
  expiresAt: string | null;
  daysLeft: number | null;
}

export interface Readiness {
  subject: SubjectKind;
  id: string;
  /** true when nothing blocks the assignment (warnings may still exist). */
  ready: boolean;
  warnings: ReadinessIssue[];
  blocking: ReadinessIssue[];
}

interface Item {
  id: string | null;
  type: DocumentType;
  title: string | null;
  expiresAt: Date | null;
  required: boolean;
}

/** The document that counts for a type: the one with the latest expiry date; undated ones only if nothing is dated. */
function currentItem(list: readonly Item[]): Item | null {
  let best: Item | null = null;
  let bestTime = Number.NEGATIVE_INFINITY;
  for (const item of list) {
    if (item.expiresAt === null) continue;
    const time = item.expiresAt.getTime();
    if (time > bestTime) {
      best = item;
      bestTime = time;
    }
  }
  return best ?? list.find((item) => item.expiresAt === null) ?? null;
}

function classify(item: Item | null, todayDay: number, endDay: number, warnMs: number): IssueCode | null {
  if (item === null) return "MISSING";
  if (item.expiresAt === null) return "NO_EXPIRY";
  const expiry = dayStart(item.expiresAt);
  if (expiry < todayDay) return "EXPIRED";
  if (expiry < endDay) return "EXPIRES_BEFORE_TRIP_END";
  if (expiry - todayDay <= warnMs) return "EXPIRING_SOON";
  return null;
}

export interface FindIssuesInput {
  subject: SubjectKind;
  documents: readonly SubjectDocument[];
  /** A driver's licence date from the profile counts as a DRIVER_LICENSE document. */
  licenseExpiresAt?: Date | null;
  requiredTypes: readonly DocumentType[];
  warnDays: number;
  window: TripWindow;
  today: Date;
}

/**
 * Required documents are (1) the policy's required types that apply to the subject and (2) documents
 * flagged `required` whose type is not already covered by (1). Mode-independent.
 */
export function findIssues(input: FindIssuesInput): RawIssue[] {
  const items: Item[] = input.documents.map((document) => ({
    id: document.id,
    type: document.type,
    title: document.title,
    expiresAt: document.expiresAt,
    required: document.required,
  }));
  if (input.subject === "driver" && input.licenseExpiresAt !== undefined && input.licenseExpiresAt !== null) {
    items.push({ id: null, type: "DRIVER_LICENSE", title: null, expiresAt: input.licenseExpiresAt, required: false });
  }

  const applicable = SUBJECT_TYPES[input.subject];
  const typeRequirements = [...new Set(input.requiredTypes)].filter((type) => applicable.includes(type));
  const targets: Array<{ type: DocumentType; item: Item | null }> = typeRequirements.map((type) => ({
    type,
    item: currentItem(items.filter((item) => item.type === type)),
  }));
  for (const item of items) {
    if (item.required && item.id !== null && !typeRequirements.includes(item.type)) targets.push({ type: item.type, item });
  }

  const todayDay = dayStart(input.today);
  const endDay = dayStart(input.window.end);
  const warnMs = input.warnDays * DAY_MS;
  const issues: RawIssue[] = [];
  for (const target of targets) {
    const code = classify(target.item, todayDay, endDay, warnMs);
    if (code === null) continue;
    issues.push({
      code,
      documentType: target.type,
      documentId: target.item?.id ?? null,
      title: target.item?.title ?? null,
      expiresAt: target.item?.expiresAt ?? null,
    });
  }
  return issues;
}

export function applyMode(
  mode: DocumentMode,
  issues: readonly RawIssue[],
  today: Date,
): Pick<Readiness, "ready" | "warnings" | "blocking"> {
  const warnings: ReadinessIssue[] = [];
  const blocking: ReadinessIssue[] = [];
  const todayDay = dayStart(today);
  for (const issue of issues) {
    const severity = severityFor(mode, issue.code);
    const entry: ReadinessIssue = {
      code: issue.code,
      severity,
      documentType: issue.documentType,
      documentId: issue.documentId,
      title: issue.title,
      expiresAt: issue.expiresAt === null ? null : issue.expiresAt.toISOString().slice(0, 10),
      daysLeft: issue.expiresAt === null ? null : Math.round((dayStart(issue.expiresAt) - todayDay) / DAY_MS),
    };
    (severity === "block" ? blocking : warnings).push(entry);
  }
  return { ready: blocking.length === 0, warnings, blocking };
}

export function evaluateReadiness(input: FindIssuesInput & { mode: DocumentMode }): Pick<Readiness, "ready" | "warnings" | "blocking"> {
  return applyMode(input.mode, findIssues(input), input.today);
}

/** Readiness of one vehicle or driver of this company for a planned trip window. */
export async function checkReadiness(
  deps: ComplianceDeps,
  companyId: string,
  subject: SubjectKind,
  id: string,
  window: TripWindow,
): Promise<Readiness> {
  const policy = await loadPolicy(deps, companyId);
  let licenseExpiresAt: Date | null = null;
  if (subject === "driver") {
    const driver = await deps.drivers.findById(companyId, id);
    if (driver === null) throw new ApiError(404, "DRIVER_NOT_FOUND");
    licenseExpiresAt = driver.licenseExpiresAt;
  } else if ((await deps.vehicles.findById(companyId, id)) === null) {
    throw new ApiError(404, "VEHICLE_NOT_FOUND");
  }
  const documents = (await deps.documentControl.documentsFor(companyId, subject, [id])).get(id) ?? [];
  const today = deps.now();
  const result = evaluateReadiness({
    subject,
    documents,
    licenseExpiresAt,
    requiredTypes: policy.requiredTypes,
    warnDays: policy.warnDaysBeforeExpiry,
    window,
    today,
    mode: policy.mode,
  });
  return { subject, id, ...result };
}

export interface ReadinessCounts {
  total: number;
  ready: number;
  expired: number;
  missing: number;
  noExpiry: number;
}
export interface DocumentControlSummary {
  today: string;
  mode: DocumentMode;
  drivers: ReadinessCounts;
  vehicles: ReadinessCounts;
}

/**
 * Today's picture of active drivers and vehicles. "ready" means no expired, missing or undated required
 * document (whatever the mode); the other three counts overlap when one subject has several problems.
 */
export async function summarizeReadiness(deps: ComplianceDeps, companyId: string): Promise<DocumentControlSummary> {
  const [policy, subjects] = await Promise.all([loadPolicy(deps, companyId), deps.documentControl.activeSubjects(companyId)]);
  const today = deps.now();

  async function count(subject: SubjectKind, refs: readonly SubjectRef[]): Promise<ReadinessCounts> {
    const documents = await deps.documentControl.documentsFor(companyId, subject, refs.map((ref) => ref.id));
    const counts: ReadinessCounts = { total: refs.length, ready: 0, expired: 0, missing: 0, noExpiry: 0 };
    for (const ref of refs) {
      const codes = new Set(
        findIssues({
          subject,
          documents: documents.get(ref.id) ?? [],
          licenseExpiresAt: ref.licenseExpiresAt,
          requiredTypes: policy.requiredTypes,
          warnDays: policy.warnDaysBeforeExpiry,
          window: { start: today, end: today },
          today,
        }).map((issue) => issue.code),
      );
      if (codes.has("EXPIRED")) counts.expired += 1;
      if (codes.has("MISSING")) counts.missing += 1;
      if (codes.has("NO_EXPIRY")) counts.noExpiry += 1;
      if (!codes.has("EXPIRED") && !codes.has("MISSING") && !codes.has("NO_EXPIRY")) counts.ready += 1;
    }
    return counts;
  }

  const [drivers, vehicles] = await Promise.all([count("driver", subjects.drivers), count("vehicle", subjects.vehicles)]);
  return { today: today.toISOString().slice(0, 10), mode: policy.mode, drivers, vehicles };
}