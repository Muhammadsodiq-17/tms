import { Currency, OrderStatus, OrderType } from "@prisma/client";
import { z } from "zod";
import { parseInstant } from "@/server/assignment/handlers";
import { hasKeys, idField, optionalText } from "@/server/domain/fields";
import { zEnum } from "@/server/http";
import type { OrderFields, OrderListQuery } from "./ports";

const countryField = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{2}$/, { message: "INVALID_VALUE" })
  .transform((value) => value.toUpperCase());

const instantField = z
  .string()
  .trim()
  .max(40)
  .refine((value) => {
    const year = parseInstant(value)?.getUTCFullYear();
    return year !== undefined && year >= 2000 && year <= 2100;
  }, { message: "INVALID_DATE" })
  .transform((value) => parseInstant(value) ?? new Date(Number.NaN));

/** Minor units as a digit string, greater than zero. Money never travels as a float. */
const priceField = z
  .string()
  .trim()
  .regex(/^[0-9]{1,15}$/, { message: "INVALID_PRICE" })
  .transform((value) => BigInt(value))
  .refine((value) => value > 0n, { message: "INVALID_PRICE" });

const twoDecimals = (value: number): boolean => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;

// No companyId, vehicleId, driverId or status: the company comes from the session and assignment has its own route.
const fieldShape = {
  clientId: idField,
  cargoCategoryId: idField,
  cargoDescription: z.string().trim().min(2).max(500),
  weightKg: z.number().int().min(1).max(100_000),
  volumeM3: z.number().min(0).max(500).refine(twoDecimals, { message: "INVALID_VALUE" }).nullable().optional(),
  priceMinor: priceField,
  currency: zEnum(Object.values(Currency)),
  originCountry: countryField.optional(),
  originCity: z.string().trim().min(2).max(80),
  originAddress: optionalText(300).optional(),
  destinationCountry: countryField.optional(),
  destinationCity: z.string().trim().min(2).max(80),
  destinationAddress: optionalText(300).optional(),
  plannedPickupAt: instantField,
  plannedDeliveryAt: instantField,
  borderCrossing: optionalText(120).optional(),
  customsNotes: optionalText(1000).optional(),
  cmrNumber: optionalText(40).optional(),
  notes: optionalText(2000).optional(),
};

export interface RuleInput {
  type: OrderType;
  originCountry: string;
  destinationCountry: string;
  plannedPickupAt: Date;
  plannedDeliveryAt: Date;
  borderCrossing: string | null;
  customsNotes: string | null;
  cmrNumber: string | null;
}

/**
 * LOCAL: both countries UZ; no border, customs or CMR data.
 * INTERNATIONAL: different countries; border crossing and CMR number required.
 */
export function orderRuleIssues(input: RuleInput): Array<{ path: string; message: string }> {
  const issues: Array<{ path: string; message: string }> = [];
  if (!(input.plannedPickupAt instanceof Date) || !(input.plannedDeliveryAt instanceof Date)) {
  return issues;
}
  if (input.plannedDeliveryAt.getTime() < input.plannedPickupAt.getTime()) {
    issues.push({ path: "plannedDeliveryAt", message: "BEFORE_PICKUP" });
  }
  if (input.type === "LOCAL") {
    if (input.originCountry !== "UZ") issues.push({ path: "originCountry", message: "LOCAL_MUST_BE_UZ" });
    if (input.destinationCountry !== "UZ") issues.push({ path: "destinationCountry", message: "LOCAL_MUST_BE_UZ" });
    for (const key of ["borderCrossing", "customsNotes", "cmrNumber"] as const) {
      if (input[key] !== null) issues.push({ path: key, message: "NOT_ALLOWED_FOR_LOCAL" });
    }
  } else {
    if (input.originCountry === input.destinationCountry) issues.push({ path: "destinationCountry", message: "SAME_COUNTRY" });
    if (input.borderCrossing === null) issues.push({ path: "borderCrossing", message: "REQUIRED" });
    if (input.cmrNumber === null) issues.push({ path: "cmrNumber", message: "REQUIRED" });
  }
  return issues;
}

const baseCreate = z.object({ type: zEnum(Object.values(OrderType)), ...fieldShape }).strict();
type CreateParsed = z.output<typeof baseCreate>;

function toRuleInput(value: CreateParsed): RuleInput {
  return {
    type: value.type,
    originCountry: value.originCountry ?? "UZ",
    destinationCountry: value.destinationCountry ?? (value.type === "LOCAL" ? "UZ" : ""),
    plannedPickupAt: value.plannedPickupAt,
    plannedDeliveryAt: value.plannedDeliveryAt,
    borderCrossing: value.borderCrossing ?? null,
    customsNotes: value.customsNotes ?? null,
    cmrNumber: value.cmrNumber ?? null,
  };
}

function toOrderFields(value: CreateParsed): OrderFields {
  return {
    type: value.type,
    clientId: value.clientId,
    cargoCategoryId: value.cargoCategoryId,
    cargoDescription: value.cargoDescription,
    weightKg: value.weightKg,
    volumeM3: value.volumeM3 ?? null,
    priceMinor: value.priceMinor,
    currency: value.currency,
    originCountry: value.originCountry ?? "UZ",
    originCity: value.originCity,
    originAddress: value.originAddress ?? null,
    destinationCountry: value.destinationCountry ?? "UZ",
    destinationCity: value.destinationCity,
    destinationAddress: value.destinationAddress ?? null,
    plannedPickupAt: value.plannedPickupAt,
    plannedDeliveryAt: value.plannedDeliveryAt,
    borderCrossing: value.borderCrossing ?? null,
    customsNotes: value.customsNotes ?? null,
    cmrNumber: value.cmrNumber ?? null,
    notes: value.notes ?? null,
  };
}

export const createOrderSchema = baseCreate
  .superRefine((value, ctx) => {
    if (value.type === "INTERNATIONAL" && value.destinationCountry === undefined) {
      ctx.addIssue({ code: "custom", path: ["destinationCountry"], message: "REQUIRED" });
    }
    for (const issue of orderRuleIssues(toRuleInput(value))) {
      ctx.addIssue({ code: "custom", path: [issue.path], message: issue.message });
    }
  })
  .transform(toOrderFields);

// The type never changes after creation, so it is not part of the update schema.
export const updateOrderSchema = z.object(fieldShape).partial().strict().refine(hasKeys, { message: "EMPTY_PATCH" });
export type UpdateOrderBody = z.infer<typeof updateOrderSchema>;

export function patchFields(body: UpdateOrderBody): Partial<OrderFields> {
  const patch: Partial<OrderFields> = {};
  for (const [key, value] of Object.entries(body)) {
    if (value !== undefined) Object.assign(patch, { [key]: value });
  }
  return patch;
}

export const statusSchema = z
  .object({
    status: zEnum(Object.values(OrderStatus)),
    reason: optionalText(500).optional(),
    note: optionalText(500).optional(),
  })
  .strict();

export const assignSchema = z.object({ vehicleId: idField, driverId: idField }).strict();

const listSchema = z.object({
  q: z.string().trim().max(100).optional(),
  type: zEnum(Object.values(OrderType)).optional(),
  status: zEnum(Object.values(OrderStatus)).optional(),
  clientId: idField.optional(),
  vehicleId: idField.optional(),
  driverId: idField.optional(),
  from: instantField.optional(),
  to: instantField.optional(),
  overdue: z.enum(["1", "true"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).max(100_000).optional(),
});

export function defaultOrderQuery(now: Date): OrderListQuery {
  return {
    q: null,
    type: null,
    status: null,
    clientId: null,
    vehicleId: null,
    driverId: null,
    from: null,
    to: null,
    overdue: false,
    now,
    limit: 50,
    offset: 0,
  };
}

/** Empty parameters (a form sends `type=`) count as not given. */
export function parseOrderListParams(params: URLSearchParams, now: Date): OrderListQuery {
  const read = (name: string): string | undefined => {
    const value = params.get(name);
    return value === null || value === "" ? undefined : value;
  };
  const parsed = listSchema.parse({
    q: read("q"),
    type: read("type"),
    status: read("status"),
    clientId: read("clientId"),
    vehicleId: read("vehicleId"),
    driverId: read("driverId"),
    from: read("from"),
    to: read("to"),
    overdue: read("overdue"),
    limit: read("limit"),
    offset: read("offset"),
  });
  return {
    q: parsed.q ?? null,
    type: parsed.type ?? null,
    status: parsed.status ?? null,
    clientId: parsed.clientId ?? null,
    vehicleId: parsed.vehicleId ?? null,
    driverId: parsed.driverId ?? null,
    from: parsed.from ?? null,
    to: parsed.to ?? null,
    overdue: parsed.overdue !== undefined,
    now,
    limit: parsed.limit ?? 50,
    offset: parsed.offset ?? 0,
  };
}
