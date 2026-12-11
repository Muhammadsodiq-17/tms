import type { ExpenseCategory, MaintenanceType } from "@prisma/client";
import type { CurrencyCode } from "@/lib/money";
import type { DomainDeps } from "@/server/domain/ports";

export interface MaintenanceEntry {
  id: string;
  vehicleId: string;
  type: MaintenanceType;
  description: string | null;
  performedAt: Date;
  odometerKm: number | null;
  costMinor: bigint;
  currency: CurrencyCode;
  vendor: string | null;
  nextDueAt: Date | null;
  nextDueOdometerKm: number | null;
  createdAt: Date;
}

export type NewMaintenanceEntry = Omit<MaintenanceEntry, "id" | "createdAt"> & {
  /** Null when there is no cost, so no expense is created. */
  expenseCategory: ExpenseCategory | null;
};

/** Every method takes companyId first and only touches that company's rows. */
export interface MaintenanceRepo {
  listByVehicle(companyId: string, vehicleId: string): Promise<MaintenanceEntry[]>;
  /** One transaction: the record, its linked expense, and the vehicle odometer raised if the reading is higher. */
  create(companyId: string, input: NewMaintenanceEntry): Promise<MaintenanceEntry>;
  clearNextDue(companyId: string, vehicleId: string, id: string): Promise<boolean>;
  /** Removes the record together with its linked expense. */
  delete(companyId: string, vehicleId: string, id: string): Promise<boolean>;
}

export interface MaintenanceDeps extends DomainDeps {
  readonly maintenance: MaintenanceRepo;
}