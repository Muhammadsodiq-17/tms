import type { Currency, OrderStatus } from "@prisma/client";
import type { GuardDeps } from "@/server/auth/guards";
import type { EntitlementRepo } from "@/server/plans/ports";

export const COUNTED_STATUSES = ["DELIVERED", "INVOICED", "PAID"] as const satisfies readonly OrderStatus[];

export interface PayrollDriver {
  id: string;
  fullName: string;
  payCurrency: Currency;
  defaultBasePayMinor: bigint;
  defaultPerTripPayMinor: bigint;
}

/** The pay defaults of one driver, replaced as a whole. */
export interface DriverPaySettings {
  payCurrency: Currency;
  defaultBasePayMinor: bigint;
  defaultPerTripPayMinor: bigint;
}

export interface PayrollAmounts {
  basePayMinor: bigint;
  tripCount: number;
  perTripPayMinor: bigint;
  deductionsMinor: bigint;
  netPayMinor: bigint;
}

export interface PayrollInput extends PayrollAmounts {
  driverId: string;
  periodStart: Date;
  periodEnd: Date;
  currency: Currency;
  notes: string | null;
}

export interface PayrollRecord extends PayrollInput {
  id: string;
  driverName: string;
  paidAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type PayrollPatch = PayrollAmounts & { notes: string | null };

export interface PayrollListQuery {
  driverId: string | null;
  status: "all" | "paid" | "unpaid";
  limit: number;
  offset: number;
}

export type PayrollFailureReason = "NOT_FOUND" | "PAID" | "OVERLAP" | "CONFLICT";
export type PayrollFailure = { ok: false; reason: PayrollFailureReason };
export type PayrollWriteResult = { ok: true; entry: PayrollRecord } | PayrollFailure;

// Every method takes companyId first and only ever touches that company's rows.
export interface PayrollRepo {
  listDrivers(companyId: string): Promise<PayrollDriver[]>;
  findDriver(companyId: string, driverId: string): Promise<PayrollDriver | null>;
  /** Replaces the pay defaults of a driver of this company; null when the driver is not in this company. */
  updateDriverPay(companyId: string, driverId: string, pay: DriverPaySettings): Promise<PayrollDriver | null>;
  countTrips(companyId: string, driverId: string, from: Date, to: Date): Promise<number>;
  overlaps(companyId: string, driverId: string, from: Date, to: Date): Promise<boolean>;
  list(companyId: string, query: PayrollListQuery): Promise<{ items: PayrollRecord[]; total: number }>;
  find(companyId: string, id: string): Promise<PayrollRecord | null>;
  /** Checks the overlap and inserts atomically. */
  create(companyId: string, input: PayrollInput): Promise<PayrollWriteResult>;
  /** Only unpaid rows that have not changed since expectedUpdatedAt. */
  update(companyId: string, id: string, expectedUpdatedAt: Date, patch: PayrollPatch): Promise<PayrollWriteResult>;
  markPaid(companyId: string, id: string, paidAt: Date): Promise<PayrollWriteResult>;
  delete(companyId: string, id: string): Promise<{ ok: true } | PayrollFailure>;
}

export interface PayrollDeps extends GuardDeps {
  readonly appUrl: string;
  readonly now: () => Date;
  readonly entitlements?: EntitlementRepo;
  readonly payroll: PayrollRepo;
}