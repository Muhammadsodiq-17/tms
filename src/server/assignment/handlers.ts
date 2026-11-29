import { z } from "zod";
import { requirePermission } from "@/server/auth/guards";
import type { ComplianceDeps } from "@/server/compliance/ports";
import { isIsoDate, idField } from "@/server/domain/fields";
import { assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import { assertCanAssign } from "./service";

const INSTANT = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2}))?$/;

/** "2026-12-01" (midnight UTC) or a full ISO date-time with a zone. */
export function parseInstant(value: string): Date | null {
  if (!INSTANT.test(value) || !isIsoDate(value.slice(0, 10))) return null;
  const time = Date.parse(value.length === 10 ? `${value}T00:00:00.000Z` : value);
  return Number.isNaN(time) ? null : new Date(time);
}

const instantField = z
  .string()
  .trim()
  .max(40)
  .refine((value) => parseInstant(value) !== null, { message: "INVALID_DATE" })
  .transform((value) => parseInstant(value) ?? new Date(Number.NaN));

const checkSchema = z
  .object({
    cargoCategoryId: idField,
    vehicleId: idField.nullable().optional(),
    driverId: idField.nullable().optional(),
    windowStart: instantField,
    windowEnd: instantField,
  })
  .strict()
  .refine((value) => (value.vehicleId ?? null) !== null || (value.driverId ?? null) !== null, {
    message: "VEHICLE_OR_DRIVER_REQUIRED",
  });

/** 200 with the check when the pair may be assigned; 409 with the full check when it may not. */
export function handleCheckAssignment(request: Request, deps: ComplianceDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("ORDERS", "EDIT")(request, deps);
    const body = await readJson(request, checkSchema);
    const check = await assertCanAssign(deps, ctx.companyId, {
      cargoCategoryId: body.cargoCategoryId,
      vehicleId: body.vehicleId ?? null,
      driverId: body.driverId ?? null,
      window: { start: body.windowStart, end: body.windowEnd },
    });
    return jsonResponse({ ok: true, check });
  });
}