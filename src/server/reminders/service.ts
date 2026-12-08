import type { DocumentType, MaintenanceType } from "@prisma/client";

export const LOOKBACK_DAYS = 365;
export const MAINTENANCE_WARN_DAYS = 14;
export const MAINTENANCE_WARN_KM = 1000;
/** Only used to order date reminders and distance reminders against each other. */
const KM_PER_DAY = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface DocumentRow {
  id: string;
  title: string;
  type: DocumentType;
  expiresAt: Date;
  vehiclePlate: string | null;
  driverName: string | null;
}

/** The newest record per vehicle and type; older records no longer define what is due. */
export interface MaintenanceRow {
  vehicleId: string;
  plate: string;
  type: MaintenanceType;
  nextDueAt: Date | null;
  nextDueOdometerKm: number | null;
  odometerKm: number;
}

export interface RemindersRepo {
  warnDays(companyId: string): Promise<number>;
  timezone(companyId: string): Promise<string>;
  documents(companyId: string, from: Date, until: Date): Promise<DocumentRow[]>;
  latestMaintenance(companyId: string): Promise<MaintenanceRow[]>;
}

export interface Reminder {
  kind: "DOCUMENT" | "MAINTENANCE";
  id: string;
  /** Document id, or vehicle id for maintenance. */
  refId: string;
  title: string;
  subject: string | null;
  type: DocumentType | MaintenanceType;
  dueOn: string | null;
  daysLeft: number | null;
  dueKm: number | null;
  kmLeft: number | null;
  severity: "overdue" | "soon";
}

export interface ReminderScope {
  documents: boolean;
  maintenance: boolean;
}

export interface RemindersResult {
  items: Reminder[];
  counts: { overdue: number; soon: number };
}

/** The calendar date in the company's time zone, as YYYY-MM-DD. */
export function localDate(now: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

const dayDiff = (isoDate: string, today: string): number =>
  Math.round((Date.parse(`${isoDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);

function urgency(item: Reminder): number {
  const parts: number[] = [];
  if (item.daysLeft !== null) parts.push(item.daysLeft);
  if (item.kmLeft !== null) parts.push(Math.floor(item.kmLeft / KM_PER_DAY));
  return parts.length === 0 ? Number.POSITIVE_INFINITY : Math.min(...parts);
}

/** Stored expiry dates are calendar dates kept as UTC midnight; "today" is the company's local date. */
export async function loadReminders(
  deps: { repo: RemindersRepo; now: () => Date },
  companyId: string,
  scope: ReminderScope,
  limit: number,
): Promise<RemindersResult> {
  const now = deps.now();
  const [zone, warnDays] = await Promise.all([deps.repo.timezone(companyId), deps.repo.warnDays(companyId)]);
  const today = localDate(now, zone);
  const items: Reminder[] = [];

  if (scope.documents) {
    const rows = await deps.repo.documents(
      companyId,
      new Date(now.getTime() - LOOKBACK_DAYS * DAY_MS),
      new Date(now.getTime() + (warnDays + 1) * DAY_MS),
    );
    for (const row of rows) {
      const dueOn = row.expiresAt.toISOString().slice(0, 10);
      const daysLeft = dayDiff(dueOn, today);
      if (daysLeft > warnDays) continue;
      items.push({
        kind: "DOCUMENT",
        id: `document:${row.id}`,
        refId: row.id,
        title: row.title,
        subject: row.vehiclePlate ?? row.driverName,
        type: row.type,
        dueOn,
        daysLeft,
        dueKm: null,
        kmLeft: null,
        severity: daysLeft < 0 ? "overdue" : "soon",
      });
    }
  }

  if (scope.maintenance) {
    for (const row of await deps.repo.latestMaintenance(companyId)) {
      const dueOn = row.nextDueAt === null ? null : row.nextDueAt.toISOString().slice(0, 10);
      const daysLeft = dueOn === null ? null : dayDiff(dueOn, today);
      const kmLeft = row.nextDueOdometerKm === null ? null : row.nextDueOdometerKm - row.odometerKm;
      const byDate = daysLeft !== null && daysLeft <= MAINTENANCE_WARN_DAYS;
      const byKm = kmLeft !== null && kmLeft <= MAINTENANCE_WARN_KM;
      if (!byDate && !byKm) continue;
      items.push({
        kind: "MAINTENANCE",
        id: `maintenance:${row.vehicleId}:${row.type}`,
        refId: row.vehicleId,
        title: row.plate,
        subject: null,
        type: row.type,
        dueOn,
        daysLeft,
        dueKm: row.nextDueOdometerKm,
        kmLeft,
        severity: (daysLeft !== null && daysLeft < 0) || (kmLeft !== null && kmLeft < 0) ? "overdue" : "soon",
      });
    }
  }

  items.sort(
    (a, b) =>
      Number(b.severity === "overdue") - Number(a.severity === "overdue") ||
      urgency(a) - urgency(b) ||
      a.title.localeCompare(b.title),
  );
  const overdue = items.filter((item) => item.severity === "overdue").length;
  return { items: items.slice(0, limit), counts: { overdue, soon: items.length - overdue } };
}