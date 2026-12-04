import type { PaymentMethod } from "@prisma/client";
import { z } from "zod";
import { CURRENCIES, minorFromJson } from "@/lib/money";
import { ApiError, zEnum } from "@/server/http";
import { parseCalendarDate } from "@/server/invoices/schema";
import type { PaymentListQuery, PaymentTotalsQuery } from "./ports";
import type { RecordPaymentInput } from "./service";

export const PAYMENT_METHODS = ["CASH", "TRANSFER", "CARD", "OTHER"] as const satisfies readonly PaymentMethod[];

const DAY_MS = 86_400_000;
const MAX_PERIOD_DAYS = 366;

const idField = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const dateField = z.string().refine((value) => parseCalendarDate(value) !== null, { message: "INVALID_DATE" });
/** Amounts travel as digit strings (minor units); the service enforces the real range. */
const minorField = z.string().regex(/^[0-9]{1,16}$/);

const MOMENT = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?Z$/;

/** A calendar day ("2026-11-25", read as 00:00 UTC) or a UTC instant ("2026-11-25T09:30:00Z"); null for anything else. */
export function parsePaidAt(value: string): Date | null {
  const day = parseCalendarDate(value);
  if (day !== null) return day;
  const match = MOMENT.exec(value);
  if (match === null || parseCalendarDate(match[1] ?? "") === null) return null;
  const moment = new Date(value);
  return Number.isNaN(moment.getTime()) ? null : moment;
}

export const recordPaymentSchema = z
  .object({
    amountMinor: minorField,
    currency: zEnum(CURRENCIES),
    method: zEnum(PAYMENT_METHODS),
    paidAt: z.string().refine((value) => parsePaidAt(value) !== null, { message: "INVALID_DATE" }).optional(),
    reference: z.string().max(100).nullable().optional(),
    notes: z.string().max(500).nullable().optional(),
  })
  .strict();

export const voidPaymentSchema = z.object({ reason: z.string().min(1).max(300) }).strict();

export type RecordPaymentBody = z.infer<typeof recordPaymentSchema>;
export type VoidPaymentBody = z.infer<typeof voidPaymentSchema>;

/** `paidAt` defaults to now. The applied amount and the rate are never read from the client. */
export function toRecordPaymentInput(body: RecordPaymentBody, now: Date): RecordPaymentInput {
  const paidAt = body.paidAt === undefined ? now : parsePaidAt(body.paidAt);
  if (paidAt === null) throw new ApiError(400, "VALIDATION_FAILED", { issues: [{ path: "paidAt", message: "INVALID_DATE" }] });
  return {
    amountMinor: minorFromJson(body.amountMinor),
    currency: body.currency,
    method: body.method,
    paidAt,
    reference: body.reference ?? null,
    notes: body.notes ?? null,
  };
}

const endOfDay = (date: Date): Date => new Date(date.getTime() + DAY_MS - 1);

function dayOrThrow(value: string, path: string): Date {
  const date = parseCalendarDate(value);
  if (date === null) throw new ApiError(400, "VALIDATION_FAILED", { issues: [{ path, message: "INVALID_DATE" }] });
  return date;
}

const listSchema = z.object({
  invoiceId: idField.optional(),
  clientId: idField.optional(),
  from: dateField.optional(),
  to: dateField.optional(),
  includeVoided: z.enum(["true", "false", "1", "0"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).max(100_000).optional(),
});

/** `to` is a whole day: payments up to its last millisecond are included. */
export function parsePaymentListParams(params: URLSearchParams): PaymentListQuery {
  const parsed = listSchema.parse({
    invoiceId: params.get("invoiceId") ?? undefined,
    clientId: params.get("clientId") ?? undefined,
    from: params.get("from") ?? undefined,
    to: params.get("to") ?? undefined,
    includeVoided: params.get("includeVoided") ?? undefined,
    limit: params.get("limit") ?? undefined,
    offset: params.get("offset") ?? undefined,
  });
  const from = parsed.from === undefined ? null : dayOrThrow(parsed.from, "from");
  const toDay = parsed.to === undefined ? null : dayOrThrow(parsed.to, "to");
  if (from !== null && toDay !== null && toDay.getTime() < from.getTime()) {
    throw new ApiError(400, "VALIDATION_FAILED", { issues: [{ path: "to", message: "BEFORE_FROM" }] });
  }
  return {
    invoiceId: parsed.invoiceId ?? null,
    clientId: parsed.clientId ?? null,
    from,
    to: toDay === null ? null : endOfDay(toDay),
    includeVoided: parsed.includeVoided === "true" || parsed.includeVoided === "1",
    limit: parsed.limit ?? 50,
    offset: parsed.offset ?? 0,
  };
}

const totalsSchema = z.object({
  from: dateField.optional(),
  to: dateField.optional(),
  clientId: idField.optional(),
});

/** Both `from` and `to`, or neither (then the current UTC month). At most 366 days; `to` is a whole day. */
export function parsePaymentTotalsParams(params: URLSearchParams, now: Date): PaymentTotalsQuery {
  const parsed = totalsSchema.parse({
    from: params.get("from") ?? undefined,
    to: params.get("to") ?? undefined,
    clientId: params.get("clientId") ?? undefined,
  });
  if ((parsed.from === undefined) !== (parsed.to === undefined)) {
    throw new ApiError(400, "VALIDATION_FAILED", { issues: [{ path: "period", message: "PERIOD_INCOMPLETE" }] });
  }

  let from: Date;
  let toDay: Date;
  if (parsed.from === undefined || parsed.to === undefined) {
    from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    toDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
  } else {
    from = dayOrThrow(parsed.from, "from");
    toDay = dayOrThrow(parsed.to, "to");
  }
  if (toDay.getTime() < from.getTime()) {
    throw new ApiError(400, "VALIDATION_FAILED", { issues: [{ path: "to", message: "BEFORE_FROM" }] });
  }
  if ((toDay.getTime() - from.getTime()) / DAY_MS + 1 > MAX_PERIOD_DAYS) {
    throw new ApiError(400, "VALIDATION_FAILED", { issues: [{ path: "period", message: "PERIOD_TOO_LONG" }] });
  }
  return { from, to: endOfDay(toDay), clientId: parsed.clientId ?? null };
}