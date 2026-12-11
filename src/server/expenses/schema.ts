import { z } from "zod";
import { CURRENCIES } from "@/lib/money";
import { hasKeys, idField, isIsoDate, optionalText } from "@/server/domain/fields";
import { ApiError, zEnum } from "@/server/http";
import { EXPENSE_CATEGORIES, type ExpenseListQuery } from "./ports";

const isoDate = z.string().trim().refine(isIsoDate, { message: "INVALID_DATE" });
const startOfDay = (value: string): Date => new Date(`${value}T00:00:00.000Z`);
const endOfDay = (value: string): Date => new Date(`${value}T23:59:59.999Z`);

/** Amounts travel as decimal strings of minor units (never as numbers). */
export const amountField = z
  .string()
  .trim()
  .regex(/^[1-9][0-9]{0,17}$/, { message: "INVALID_AMOUNT" })
  .transform((value) => BigInt(value));

const category = zEnum(EXPENSE_CATEGORIES);
const currency = zEnum(CURRENCIES);

export const createExpenseSchema = z.strictObject({
  category,
  amountMinor: amountField,
  currency,
  incurredAt: isoDate.transform(startOfDay),
  description: optionalText(500).optional(),
  orderId: idField.nullable().optional(),
  vehicleId: idField.nullable().optional(),
  driverId: idField.nullable().optional(),
});

export const updateExpenseSchema = z
  .strictObject({
    category: category.optional(),
    amountMinor: amountField.optional(),
    currency: currency.optional(),
    incurredAt: isoDate.transform(startOfDay).optional(),
    description: optionalText(500).optional(),
    orderId: idField.nullable().optional(),
    vehicleId: idField.nullable().optional(),
    driverId: idField.nullable().optional(),
  })
  .refine(hasKeys, { message: "EMPTY_PATCH" });

export type CreateExpenseFields = z.output<typeof createExpenseSchema>;
export type UpdateExpenseFields = z.output<typeof updateExpenseSchema>;

const listSchema = z.object({
  category: category.optional(),
  currency: currency.optional(),
  source: zEnum(["all", "manual", "linked"] as const).optional(),
  orderId: idField.optional(),
  vehicleId: idField.optional(),
  driverId: idField.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).max(100_000).optional(),
});

function param(params: URLSearchParams, name: string): string | undefined {
  const value = params.get(name);
  return value === null || value === "" ? undefined : value;
}

export function parseExpenseListParams(params: URLSearchParams): ExpenseListQuery {
  const parsed = listSchema.parse({
    category: param(params, "category"),
    currency: param(params, "currency"),
    source: param(params, "source"),
    orderId: param(params, "orderId"),
    vehicleId: param(params, "vehicleId"),
    driverId: param(params, "driverId"),
    from: param(params, "from"),
    to: param(params, "to"),
    q: param(params, "q"),
    limit: param(params, "limit"),
    offset: param(params, "offset"),
  });
  if (parsed.from !== undefined && parsed.to !== undefined && parsed.to < parsed.from) {
    throw new ApiError(400, "INVALID_RANGE");
  }
  return {
    category: parsed.category ?? null,
    currency: parsed.currency ?? null,
    source: parsed.source ?? "all",
    orderId: parsed.orderId ?? null,
    vehicleId: parsed.vehicleId ?? null,
    driverId: parsed.driverId ?? null,
    from: parsed.from === undefined ? null : startOfDay(parsed.from),
    to: parsed.to === undefined ? null : endOfDay(parsed.to),
    q: parsed.q ?? null,
    limit: parsed.limit ?? 50,
    offset: parsed.offset ?? 0,
  };
}