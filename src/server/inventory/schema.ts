import { StockMovementType } from "@prisma/client";
import { z } from "zod";
import { CURRENCIES, tryParseMinor, type CurrencyCode } from "@/lib/money";
import { hasKeys, idField, optionalDate, optionalText } from "@/server/domain/fields";
import { zEnum } from "@/server/http";
import { MAX_QUANTITY, type ItemInput } from "./ports";

const MAX_COST_MINOR = 1_000_000_000_000_000n;

/** Empty text means a cost of zero. Null means the text is not an acceptable amount. */
export function parseCost(value: string, currency: CurrencyCode): bigint | null {
  if (value === "") return 0n;
  const minor = tryParseMinor(value, currency);
  return minor === null || minor < 0n || minor > MAX_COST_MINOR ? null : minor;
}

const costText = z.string().trim().max(32);

const itemShape = {
  sku: z.string().trim().min(1).max(64).transform((value) => value.toUpperCase()),
  name: z.string().trim().min(1).max(160),
  unit: z.string().trim().min(1).max(16).optional(),
  minQuantity: z.number().int().min(0).max(MAX_QUANTITY).optional(),
  unitCost: costText.optional(),
  currency: zEnum(CURRENCIES),
  location: optionalText(120).optional(),
  isActive: z.boolean().optional(),
};

export const createItemSchema = z
  .object(itemShape)
  .strict()
  .transform((body, ctx): ItemInput => {
    const unitCostMinor = parseCost(body.unitCost ?? "", body.currency);
    if (unitCostMinor === null) {
      ctx.addIssue({ code: "custom", path: ["unitCost"], message: "INVALID_AMOUNT" });
      return z.NEVER;
    }
    return {
      sku: body.sku,
      name: body.name,
      unit: body.unit ?? "pcs",
      minQuantity: body.minQuantity ?? 0,
      unitCostMinor,
      currency: body.currency,
      location: body.location ?? null,
      isActive: body.isActive ?? true,
    };
  });

export const updateItemSchema = z
  .object(itemShape)
  .partial()
  .strict()
  .refine(hasKeys, { message: "EMPTY_PATCH" })
  .transform(({ unitCost, currency, ...rest }, ctx): Partial<ItemInput> => {
    if (unitCost === undefined && currency === undefined) return rest;
    // An amount and its currency only make sense together.
    if (unitCost === undefined || currency === undefined) {
      ctx.addIssue({ code: "custom", path: ["unitCost"], message: "COST_NEEDS_CURRENCY" });
      return z.NEVER;
    }
    const unitCostMinor = parseCost(unitCost, currency);
    if (unitCostMinor === null) {
      ctx.addIssue({ code: "custom", path: ["unitCost"], message: "INVALID_AMOUNT" });
      return z.NEVER;
    }
    return { ...rest, currency, unitCostMinor };
  });

/** Accepts text too, because a number input cannot take the minus sign of an adjustment. */
const quantityField = z
  .union([z.number(), z.string().trim().regex(/^-?\d{1,10}$/).transform(Number)])
  .refine((value) => Number.isInteger(value) && value !== 0 && Math.abs(value) <= MAX_QUANTITY, {
    message: "INVALID_QUANTITY",
  });

export const movementSchema = z
  .object({
    type: zEnum(Object.values(StockMovementType)),
    quantity: quantityField,
    /** In the item's currency. Only for IN. */
    unitCost: costText.optional(),
    vehicleId: idField.nullable().optional(),
    note: optionalText(500).optional(),
    occurredAt: optionalDate.optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    if (body.type !== "ADJUSTMENT" && body.quantity < 0) {
      ctx.addIssue({ code: "custom", path: ["quantity"], message: "INVALID_QUANTITY" });
    }
    if (body.type === "ADJUSTMENT" && (body.note === undefined || body.note === null)) {
      ctx.addIssue({ code: "custom", path: ["note"], message: "REQUIRED" });
    }
    if (body.type !== "IN" && body.unitCost !== undefined && body.unitCost !== "") {
      ctx.addIssue({ code: "custom", path: ["unitCost"], message: "ONLY_FOR_IN" });
    }
  });

export type MovementBody = z.output<typeof movementSchema>;