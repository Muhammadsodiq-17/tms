import type { OrderStatus } from "@prisma/client";
import type { CurrencyCode } from "@/lib/money";
import type { DomainDeps } from "@/server/domain/ports";

/** A driver is "assigned" to a vehicle while one of their orders with it is in these states. */
export const ACTIVE_ASSIGNMENT_STATUSES: readonly OrderStatus[] = ["ASSIGNED", "LOADING", "IN_TRANSIT"];

export interface FuelEntry {
  id: string;
  vehicleId: string;
  driverId: string | null;
  orderId: string | null;
  /** Hundredths of a litre (12.5 L = 1250). */
  litersCenti: number;
  totalMinor: bigint;
  currency: CurrencyCode;
  odometerKm: number | null;
  station: string | null;
  fullTank: boolean;
  filledAt: Date;
  createdAt: Date;
}

export type NewFuelEntry = Omit<FuelEntry, "id" | "createdAt">;

export interface Assignment {
  vehicleId: string;
  orderId: string;
}

/** Every method takes companyId first and only touches that company's rows. */
export interface FuelRepo {
  /** The newest 500 entries of one vehicle, in any order. */
  listByVehicle(companyId: string, vehicleId: string): Promise<FuelEntry[]>;
  /** One transaction: the log, its linked FUEL expense, and the vehicle odometer raised if the reading is higher. */
  create(companyId: string, input: NewFuelEntry): Promise<FuelEntry>;
  /** Removes the log together with its linked expense. False when this company has no such log on the vehicle. */
  delete(companyId: string, vehicleId: string, id: string): Promise<boolean>;
  activeAssignments(companyId: string, driverId: string): Promise<Assignment[]>;
  anomalyPercent(companyId: string): Promise<number>;
  setAnomalyPercent(companyId: string, percent: number): Promise<void>;
}

export interface FuelDeps extends DomainDeps {
  readonly fuel: FuelRepo;
}
