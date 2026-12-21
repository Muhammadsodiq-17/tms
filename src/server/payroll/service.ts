import { notFound } from "@/server/domain/http";
import { ApiError } from "@/server/http";
import { periodEndOf, periodStartOf } from "./period";
import type { PayrollDeps, PayrollDriver, PayrollFailureReason, PayrollInput, PayrollRecord, PayrollWriteResult } from "./ports";
import type { CreatePayrollFields, DriverPayFields, UpdatePayrollFields } from "./schema";

type Deps = Pick<PayrollDeps, "payroll" | "now">;

const MAX_AMOUNT = BigInt("9223372036854775807");

export function netPay(base: bigint, trips: number, perTrip: bigint, deductions: bigint): bigint {
  const net = base + BigInt(trips) * perTrip - deductions;
  if (net < BigInt(0)) throw new ApiError(400, "NEGATIVE_NET_PAY");
  if (net > MAX_AMOUNT) throw new ApiError(400, "AMOUNT_TOO_LARGE");
  return net;
}

function failure(reason: PayrollFailureReason): ApiError {
  if (reason === "PAID") return new ApiError(409, "PAYROLL_PAID");
  if (reason === "OVERLAP") return new ApiError(409, "PERIOD_OVERLAP");
  if (reason === "CONFLICT") return new ApiError(409, "CONCURRENT_UPDATE");
  return notFound();
}

function unwrap(result: PayrollWriteResult): PayrollRecord {
  if (!result.ok) throw failure(result.reason);
  return result.entry;
}

async function buildInput(deps: Deps, companyId: string, fields: CreatePayrollFields): Promise<PayrollInput> {
  if (fields.periodEnd < fields.periodStart) throw new ApiError(400, "INVALID_RANGE");
  const driver = await deps.payroll.findDriver(companyId, fields.driverId);
  if (driver === null) throw new ApiError(400, "DRIVER_NOT_FOUND");
  const periodStart = periodStartOf(fields.periodStart);
  const periodEnd = periodEndOf(fields.periodEnd);
  const tripCount = await deps.payroll.countTrips(companyId, driver.id, periodStart, periodEnd);
  const basePayMinor = fields.basePayMinor ?? driver.defaultBasePayMinor;
  const perTripPayMinor = fields.perTripPayMinor ?? driver.defaultPerTripPayMinor;
  const deductionsMinor = fields.deductionsMinor ?? BigInt(0);
  return {
    driverId: driver.id,
    periodStart,
    periodEnd,
    currency: driver.payCurrency,
    basePayMinor,
    tripCount,
    perTripPayMinor,
    deductionsMinor,
    netPayMinor: netPay(basePayMinor, tripCount, perTripPayMinor, deductionsMinor),
    notes: fields.notes ?? null,
  };
}

export async function previewPayroll(deps: Deps, companyId: string, fields: CreatePayrollFields) {
  const input = await buildInput(deps, companyId, fields);
  const overlaps = await deps.payroll.overlaps(companyId, input.driverId, input.periodStart, input.periodEnd);
  return { input, overlaps };
}

export async function createPayroll(deps: Deps, companyId: string, fields: CreatePayrollFields): Promise<PayrollRecord> {
  return unwrap(await deps.payroll.create(companyId, await buildInput(deps, companyId, fields)));
}

export async function getPayroll(deps: Deps, companyId: string, id: string): Promise<PayrollRecord> {
  const entry = await deps.payroll.find(companyId, id);
  if (entry === null) throw notFound();
  return entry;
}

export async function updatePayroll(
  deps: Deps,
  companyId: string,
  id: string,
  fields: UpdatePayrollFields,
): Promise<PayrollRecord> {
  const current = await getPayroll(deps, companyId, id);
  if (current.paidAt !== null) throw failure("PAID");
  const tripCount =
    fields.recount === true
      ? await deps.payroll.countTrips(companyId, current.driverId, current.periodStart, current.periodEnd)
      : current.tripCount;
  const basePayMinor = fields.basePayMinor ?? current.basePayMinor;
  const perTripPayMinor = fields.perTripPayMinor ?? current.perTripPayMinor;
  const deductionsMinor = fields.deductionsMinor ?? current.deductionsMinor;
  return unwrap(
    await deps.payroll.update(companyId, id, current.updatedAt, {
      basePayMinor,
      tripCount,
      perTripPayMinor,
      deductionsMinor,
      netPayMinor: netPay(basePayMinor, tripCount, perTripPayMinor, deductionsMinor),
      notes: fields.notes === undefined ? current.notes : fields.notes,
    }),
  );
}

export async function payPayroll(deps: Deps, companyId: string, id: string): Promise<PayrollRecord> {
  return unwrap(await deps.payroll.markPaid(companyId, id, deps.now()));
}

export async function updateDriverPay(deps: Deps, companyId: string, driverId: string, fields: DriverPayFields): Promise<PayrollDriver> {
  const driver = await deps.payroll.updateDriverPay(companyId, driverId, fields);
  if (driver === null) throw notFound();
  return driver;
}

export async function deletePayroll(deps: Deps, companyId: string, id: string): Promise<void> {
  const result = await deps.payroll.delete(companyId, id);
  if (!result.ok) throw failure(result.reason);
}