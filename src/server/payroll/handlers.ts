import { minorToJson } from "@/lib/money";
import { requirePermission, type AuthContext } from "@/server/auth/guards";
import { parseId } from "@/server/domain/http";
import { assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import { requireWritable } from "@/server/plans/writable";
import { payrollDayOf } from "./period";
import type { PayrollDeps, PayrollDriver, PayrollInput, PayrollRecord } from "./ports";
import { createPayrollSchema, driverPaySchema, parsePayrollListParams, updatePayrollSchema } from "./schema";
import { createPayroll, deletePayroll, getPayroll, payPayroll, previewPayroll, updateDriverPay, updatePayroll } from "./service";

function calculationJson(input: PayrollInput) {
  return {
    driverId: input.driverId,
    periodStart: payrollDayOf(input.periodStart),
    periodEnd: payrollDayOf(input.periodEnd),
    currency: input.currency,
    basePayMinor: minorToJson(input.basePayMinor),
    tripCount: input.tripCount,
    perTripPayMinor: minorToJson(input.perTripPayMinor),
    deductionsMinor: minorToJson(input.deductionsMinor),
    netPayMinor: minorToJson(input.netPayMinor),
    notes: input.notes,
  };
}

export function payrollJson(entry: PayrollRecord) {
  return {
    ...calculationJson(entry),
    id: entry.id,
    driverName: entry.driverName,
    paidAt: entry.paidAt === null ? null : entry.paidAt.toISOString(),
    createdAt: entry.createdAt.toISOString(),
  };
}

function requireFinanceViewer(request: Request, deps: PayrollDeps): Promise<AuthContext> {
  return requirePermission("FINANCE", "VIEW")(request, deps);
}

/** FINANCE permission for the action, then the expired-subscription write block. Reads are never blocked. */
async function requireFinanceEditor(
  request: Request,
  deps: PayrollDeps,
  action: "EDIT" | "DELETE" = "EDIT",
): Promise<AuthContext> {
  const ctx = await requirePermission("FINANCE", action)(request, deps);
  await requireWritable(request, deps, ctx);
  return ctx;
}

export function handleListPayroll(request: Request, deps: PayrollDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requireFinanceViewer(request, deps);
    const query = parsePayrollListParams(new URL(request.url).searchParams);
    const page = await deps.payroll.list(ctx.companyId, query);
    return jsonResponse({ items: page.items.map(payrollJson), total: page.total });
  });
}

/** A POST that only computes: FINANCE VIEW is enough and the expired-subscription block does not apply. */
export function handlePreviewPayroll(request: Request, deps: PayrollDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requireFinanceViewer(request, deps);
    const fields = await readJson(request, createPayrollSchema);
    const { input, overlaps } = await previewPayroll(deps, ctx.companyId, fields);
    return jsonResponse({ preview: { ...calculationJson(input), overlaps } });
  });
}

export function handleCreatePayroll(request: Request, deps: PayrollDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requireFinanceEditor(request, deps);
    const fields = await readJson(request, createPayrollSchema);
    return jsonResponse({ entry: payrollJson(await createPayroll(deps, ctx.companyId, fields)) }, 201);
  });
}

export function handleGetPayroll(request: Request, deps: PayrollDeps, id: string): Promise<Response> {
  return handle(async () => {
    const ctx = await requireFinanceViewer(request, deps);
    return jsonResponse({ entry: payrollJson(await getPayroll(deps, ctx.companyId, parseId(id))) });
  });
}

export function handleUpdatePayroll(request: Request, deps: PayrollDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requireFinanceEditor(request, deps);
    const entryId = parseId(id);
    const fields = await readJson(request, updatePayrollSchema);
    return jsonResponse({ entry: payrollJson(await updatePayroll(deps, ctx.companyId, entryId, fields)) });
  });
}

export function handlePayPayroll(request: Request, deps: PayrollDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requireFinanceEditor(request, deps);
    return jsonResponse({ entry: payrollJson(await payPayroll(deps, ctx.companyId, parseId(id))) });
  });
}

function driverPayJson(driver: PayrollDriver) {
  return {
    id: driver.id,
    fullName: driver.fullName,
    payCurrency: driver.payCurrency,
    defaultBasePayMinor: minorToJson(driver.defaultBasePayMinor),
    defaultPerTripPayMinor: minorToJson(driver.defaultPerTripPayMinor),
  };
}

/** The pay defaults of one driver: FINANCE EDIT like the entries that use them, and the expired-subscription write block. */
export function handleUpdateDriverPay(request: Request, deps: PayrollDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requireFinanceEditor(request, deps);
    const driverId = parseId(id);
    const fields = await readJson(request, driverPaySchema);
    return jsonResponse({ driver: driverPayJson(await updateDriverPay(deps, ctx.companyId, driverId, fields)) });
  });
}

export function handleDeletePayroll(request: Request, deps: PayrollDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requireFinanceEditor(request, deps, "DELETE");
    await deletePayroll(deps, ctx.companyId, parseId(id));
    return jsonResponse({ ok: true });
  });
}