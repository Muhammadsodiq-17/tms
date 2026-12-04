import type { InvoiceStatus } from "@prisma/client";
import { z } from "zod";
import { CURRENCIES, minorFromJson } from "@/lib/money";
import { ApiError, zEnum } from "@/server/http";
import type { InvoiceFields, InvoiceItemInput, InvoiceListQuery, InvoicePatch } from "./ports";

export const INVOICE_STATUSES = ["DRAFT", "SENT", "PARTIAL", "PAID", "VOID"] as const satisfies readonly InvoiceStatus[];

/** "2026-11-25" -> that day at 00:00 UTC; null for anything else, including impossible dates like 2026-02-30. */
export function parseCalendarDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match === null) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value ? date : null;
}

const idField = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const dateField = z.string().refine((value) => parseCalendarDate(value) !== null, { message: "INVALID_DATE" });
/** Amounts travel as digit strings (minor units); the service enforces the real range. */
const minorField = z.string().regex(/^[0-9]{1,16}$/);

const itemSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("order"), orderId: idField }).strict(),
  z
    .object({
      kind: z.literal("line"),
      description: z.string().min(1).max(300),
      quantity: z.number().int().min(1).max(1_000_000),
      unitPriceMinor: minorField,
    })
    .strict(),
]);

export const createInvoiceSchema = z
  .object({
    clientId: idField,
    currency: zEnum(CURRENCIES),
    issueDate: dateField,
    dueDate: dateField.nullable().optional(),
    taxRateBps: z.number().int().min(0).max(10_000).optional(),
    notes: z.string().max(1000).nullable().optional(),
    items: z.array(itemSchema).min(1).max(100),
  })
  .strict();

export const updateInvoiceSchema = createInvoiceSchema
  .partial()
  .refine((body) => Object.keys(body).length > 0, { message: "EMPTY_PATCH" });

export const voidSchema = z.object({ reason: z.string().min(1).max(300) }).strict();

export type CreateInvoiceBody = z.infer<typeof createInvoiceSchema>;
export type UpdateInvoiceBody = z.infer<typeof updateInvoiceSchema>;
export type VoidBody = z.infer<typeof voidSchema>;

function dateOrThrow(value: string, path: string): Date {
  const date = parseCalendarDate(value);
  if (date === null) throw new ApiError(400, "VALIDATION_FAILED", { issues: [{ path, message: "INVALID_DATE" }] });
  return date;
}

function toItemInput(item: CreateInvoiceBody["items"][number]): InvoiceItemInput {
  if (item.kind === "order") return { kind: "order", orderId: item.orderId };
  return { kind: "line", description: item.description, quantity: item.quantity, unitPriceMinor: minorFromJson(item.unitPriceMinor) };
}

export function toInvoiceFields(body: CreateInvoiceBody): InvoiceFields {
  return {
    clientId: body.clientId,
    currency: body.currency,
    issueDate: dateOrThrow(body.issueDate, "issueDate"),
    dueDate: body.dueDate === undefined || body.dueDate === null ? null : dateOrThrow(body.dueDate, "dueDate"),
    taxRateBps: body.taxRateBps ?? 0,
    notes: body.notes ?? null,
    items: body.items.map(toItemInput),
  };
}

/** Only the keys the caller sent; `dueDate: null` and `notes: null` clear the field. */
export function toInvoicePatch(body: UpdateInvoiceBody): InvoicePatch {
  const patch: InvoicePatch = {};
  if (body.clientId !== undefined) patch.clientId = body.clientId;
  if (body.currency !== undefined) patch.currency = body.currency;
  if (body.issueDate !== undefined) patch.issueDate = dateOrThrow(body.issueDate, "issueDate");
  if (body.dueDate !== undefined) patch.dueDate = body.dueDate === null ? null : dateOrThrow(body.dueDate, "dueDate");
  if (body.taxRateBps !== undefined) patch.taxRateBps = body.taxRateBps;
  if (body.notes !== undefined) patch.notes = body.notes;
  if (body.items !== undefined) patch.items = body.items.map(toItemInput);
  return patch;
}

const listSchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: zEnum(INVOICE_STATUSES).optional(),
  clientId: idField.optional(),
  from: dateField.optional(),
  to: dateField.optional(),
  overdue: z.enum(["true", "false", "1", "0"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).max(100_000).optional(),
});

export function parseInvoiceListParams(params: URLSearchParams, now: Date): InvoiceListQuery {
  const parsed = listSchema.parse({
    q: params.get("q") ?? undefined,
    status: params.get("status") ?? undefined,
    clientId: params.get("clientId") ?? undefined,
    from: params.get("from") ?? undefined,
    to: params.get("to") ?? undefined,
    overdue: params.get("overdue") ?? undefined,
    limit: params.get("limit") ?? undefined,
    offset: params.get("offset") ?? undefined,
  });
  const from = parsed.from === undefined ? null : dateOrThrow(parsed.from, "from");
  const to = parsed.to === undefined ? null : dateOrThrow(parsed.to, "to");
  if (from !== null && to !== null && to.getTime() < from.getTime()) {
    throw new ApiError(400, "VALIDATION_FAILED", { issues: [{ path: "to", message: "BEFORE_FROM" }] });
  }
  return {
    q: parsed.q === undefined || parsed.q === "" ? null : parsed.q,
    status: parsed.status ?? null,
    clientId: parsed.clientId ?? null,
    from,
    to,
    overdueOnly: parsed.overdue === "true" || parsed.overdue === "1",
    now,
    limit: parsed.limit ?? 50,
    offset: parsed.offset ?? 0,
  };
}