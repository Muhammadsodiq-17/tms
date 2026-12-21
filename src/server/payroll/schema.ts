import { z } from "zod";
import { CURRENCIES } from "@/lib/money";
import { hasKeys, idField, isIsoDate, optionalText } from "@/server/domain/fields";
import { zEnum } from "@/server/http";
import type { PayrollListQuery } from "./ports";

const isoDate = z.string().trim().refine(isIsoDate, { message: "INVALID_DATE" });

/** Decimal string of minor units; zero is allowed. */
const amount = z
  .string()
  .trim()
  .regex(/^(0|[1-9][0-9]{0,17})$/, { message: "INVALID_AMOUNT" })
  .transform((value) => BigInt(value));

export const createPayrollSchema = z.strictObject({
  driverId: idField,
  periodStart: isoDate,
  periodEnd: isoDate,
  basePayMinor: amount.optional(),
  perTripPayMinor: amount.optional(),
  deductionsMinor: amount.optional(),
  notes: optionalText(500).optional(),
});

export const updatePayrollSchema = z
  .strictObject({
    basePayMinor: amount.optional(),
    perTripPayMinor: amount.optional(),
    deductionsMinor: amount.optional(),
    notes: optionalText(500).optional(),
    recount: z.boolean().optional(),
  })
  .refine(hasKeys, { message: "EMPTY_PATCH" });

/** All three together: amounts only make sense in the currency they are entered in. */
export const driverPaySchema = z.strictObject({
  payCurrency: zEnum(CURRENCIES),
  defaultBasePayMinor: amount,
  defaultPerTripPayMinor: amount,
});

export type DriverPayFields = z.output<typeof driverPaySchema>;
export type CreatePayrollFields = z.output<typeof createPayrollSchema>;
export type UpdatePayrollFields = z.output<typeof updatePayrollSchema>;

const listSchema = z.object({
  driverId: idField.optional(),
  status: zEnum(["all", "paid", "unpaid"] as const).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).max(100_000).optional(),
});

export function parsePayrollListParams(params: URLSearchParams): PayrollListQuery {
  const param = (name: string): string | undefined => params.get(name) || undefined;
  const parsed = listSchema.parse({
    driverId: param("driverId"),
    status: param("status"),
    limit: param("limit"),
    offset: param("offset"),
  });
  return {
    driverId: parsed.driverId ?? null,
    status: parsed.status ?? "all",
    limit: parsed.limit ?? 50,
    offset: parsed.offset ?? 0,
  };
}