import type { DocumentOwner, DomainDeps, ExpiringDocument } from "@/server/domain/ports";

const DAY_MS = 86_400_000;
export const DEFAULT_WARN_DAYS = 30;

export type ExpiryStatus = "none" | "ok" | "soon" | "expired";
export interface ExpirySummary {
  status: ExpiryStatus;
  nextExpiresAt: Date | null;
  daysLeft: number | null;
}
export const NO_EXPIRY: ExpirySummary = { status: "none", nextExpiresAt: null, daysLeft: null };

const startOfUtcDay = (date: Date): number => Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());

/** Whole calendar days (UTC) from today to the expiry day. 0 = expires today, negative = already expired. */
export function daysUntil(expiresAt: Date, now: Date): number {
  return Math.round((startOfUtcDay(expiresAt) - startOfUtcDay(now)) / DAY_MS);
}

export function summarizeExpiry(expiresAt: Date | null, now: Date, warnDays: number): ExpirySummary {
  if (expiresAt === null) return NO_EXPIRY;
  const daysLeft = daysUntil(expiresAt, now);
  const status: ExpiryStatus = daysLeft < 0 ? "expired" : daysLeft <= warnDays ? "soon" : "ok";
  return { status, nextExpiresAt: expiresAt, daysLeft };
}

export function earliest(...dates: ReadonlyArray<Date | null | undefined>): Date | null {
  let best: Date | null = null;
  for (const date of dates) {
    if (date !== null && date !== undefined && (best === null || date < best)) best = date;
  }
  return best;
}

/** Earliest expiry per owner (documents plus optional extra dates such as a driver's licence date). */
export async function loadExpirySummaries(
  deps: DomainDeps,
  companyId: string,
  owner: DocumentOwner,
  ids: readonly string[],
  extra: ReadonlyMap<string, Date | null> = new Map(),
): Promise<Map<string, ExpirySummary>> {
  const [fromDocuments, warnDays] = await Promise.all([
    deps.documents.earliestExpiryByOwner(companyId, owner, ids),
    deps.documents.warnDays(companyId),
  ]);
  const now = deps.now();
  const result = new Map<string, ExpirySummary>();
  for (const id of ids) {
    result.set(id, summarizeExpiry(earliest(fromDocuments.get(id), extra.get(id)), now, warnDays));
  }
  return result;
}

export interface ExpiringItem extends ExpiringDocument {
  daysLeft: number;
}

/** Documents that expire within `withinDays` days (already expired ones included), soonest first. */
export async function listExpiringDocuments(
  deps: DomainDeps,
  companyId: string,
  withinDays: number,
): Promise<ExpiringItem[]> {
  const days = Math.min(Math.max(Math.trunc(withinDays), 0), 3650);
  const now = deps.now();
  const until = new Date(startOfUtcDay(now) + (days + 1) * DAY_MS - 1);
  const documents = await deps.documents.listExpiring(companyId, until);
  return documents.map((document) => ({ ...document, daysLeft: daysUntil(document.expiresAt, now) }));
}