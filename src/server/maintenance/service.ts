import type { ExpenseCategory, MaintenanceType } from "@prisma/client";
import { daysUntil } from "@/server/documents/expiry";
import { notFound } from "@/server/domain/http";
import { ApiError } from "@/server/http";
import type { MaintenanceDeps, MaintenanceEntry } from "./ports";
import type { CreateMaintenanceBody } from "./schema";

const DAY_MS = 86_400_000;
export const WARN_DAYS = 14;
export const WARN_KM = 1000;

/** Types where a newer record replaces the older reminder. */
const RECURRING: readonly MaintenanceType[] = ["OIL", "TIRES", "INSPECTION"];

export type DueStatus = "overdue" | "soon" | "ok";

export interface Reminder {
  entryId: string;
  type: MaintenanceType;
  nextDueAt: Date | null;
  nextDueOdometerKm: number | null;
  daysLeft: number | null;
  kmLeft: number | null;
  status: DueStatus;
}

const RANK: Readonly<Record<DueStatus, number>> = { overdue: 0, soon: 1, ok: 2 };

function statusOf(left: number | null, warn: number): DueStatus {
  if (left === null) return "ok";
  if (left < 0) return "overdue";
  return left <= warn ? "soon" : "ok";
}

const newestFirst = (a: MaintenanceEntry, b: MaintenanceEntry): number =>
  b.performedAt.getTime() - a.performedAt.getTime() || b.createdAt.getTime() - a.createdAt.getTime();

/** Open reminders, most urgent first. Date and km are both checked; the worse one wins. */
export function dueReminders(entries: readonly MaintenanceEntry[], odometerKm: number, now: Date): Reminder[] {
  const seen = new Set<MaintenanceType>();
  const reminders: Reminder[] = [];
  for (const entry of [...entries].sort(newestFirst)) {
    if (RECURRING.includes(entry.type)) {
      if (seen.has(entry.type)) continue;
      seen.add(entry.type);
    }
    if (entry.nextDueAt === null && entry.nextDueOdometerKm === null) continue;
    const daysLeft = entry.nextDueAt === null ? null : daysUntil(entry.nextDueAt, now);
    const kmLeft = entry.nextDueOdometerKm === null ? null : entry.nextDueOdometerKm - odometerKm;
    const byDate = statusOf(daysLeft, WARN_DAYS);
    const byKm = statusOf(kmLeft, WARN_KM);
    reminders.push({
      entryId: entry.id,
      type: entry.type,
      nextDueAt: entry.nextDueAt,
      nextDueOdometerKm: entry.nextDueOdometerKm,
      daysLeft,
      kmLeft,
      status: RANK[byDate] <= RANK[byKm] ? byDate : byKm,
    });
  }
  return reminders.sort((a, b) => RANK[a.status] - RANK[b.status]);
}

export function expenseCategoryFor(type: MaintenanceType): ExpenseCategory {
  return type === "OIL" || type === "TIRES" || type === "REPAIR" ? "REPAIR" : "OTHER";
}

async function loadVehicle(deps: MaintenanceDeps, companyId: string, vehicleId: string) {
  const vehicle = await deps.vehicles.findById(companyId, vehicleId);
  if (vehicle === null) throw notFound();
  return vehicle;
}

export async function listMaintenance(deps: MaintenanceDeps, companyId: string, vehicleId: string) {
  const vehicle = await loadVehicle(deps, companyId, vehicleId);
  const entries = await deps.maintenance.listByVehicle(companyId, vehicleId);
  return {
    items: [...entries].sort(newestFirst),
    reminders: dueReminders(entries, vehicle.odometerKm, deps.now()),
  };
}

export async function addMaintenance(
  deps: MaintenanceDeps,
  companyId: string,
  vehicleId: string,
  body: CreateMaintenanceBody,
): Promise<MaintenanceEntry> {
  await loadVehicle(deps, companyId, vehicleId);
  // One day of slack covers time zones ahead of UTC.
  if (body.performedAt.getTime() > deps.now().getTime() + DAY_MS) throw new ApiError(400, "FUTURE_DATE");
  return deps.maintenance.create(companyId, {
    ...body,
    vehicleId,
    expenseCategory: body.costMinor > 0n ? expenseCategoryFor(body.type) : null,
  });
}

export async function clearReminder(
  deps: MaintenanceDeps,
  companyId: string,
  vehicleId: string,
  id: string,
): Promise<void> {
  if (!(await deps.maintenance.clearNextDue(companyId, vehicleId, id))) throw notFound();
}

export async function removeMaintenance(
  deps: MaintenanceDeps,
  companyId: string,
  vehicleId: string,
  id: string,
): Promise<void> {
  if (!(await deps.maintenance.delete(companyId, vehicleId, id))) throw notFound();
}