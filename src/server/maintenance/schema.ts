import { MaintenanceType } from "@prisma/client";
import { z } from "zod";
import { CURRENCIES, tryParseMinor } from "@/lib/money";
import { isIsoDate, optionalDate, optionalText } from "@/server/domain/fields";
import { zEnum } from "@/server/http";

const MAX_COST_MINOR = 1_000_000_000_000_000n;

const performedAtField = z
  .string()
  .trim()
  .refine(isIsoDate, { message: "INVALID_DATE" })
  .transform((value) => new Date(`${value}T00:00:00.000Z`));

const odometerField = z.number().int().min(0).max(5_000_000).nullable().optional();

export const createMaintenanceSchema = z
  .object({
    type: zEnum(Object.values(MaintenanceType)),
    performedAt: performedAtField,
    description: optionalText(1000).optional(),
    vendor: optionalText(120).optional(),
    odometerKm: odometerField,
    cost: z.string().trim().max(32).optional(),
    currency: zEnum(CURRENCIES),
    nextDueAt: optionalDate.optional(),
    nextDueOdometerKm: odometerField,
  })
  .strict()
  .transform(({ cost, ...rest }, ctx) => {
    const costMinor = cost === undefined || cost === "" ? 0n : tryParseMinor(cost, rest.currency);
    if (costMinor === null || costMinor < 0n || costMinor > MAX_COST_MINOR) {
      ctx.addIssue({ code: "custom", path: ["cost"], message: "INVALID_AMOUNT" });
      return z.NEVER;
    }
    const nextDueAt = rest.nextDueAt ?? null;
    if (nextDueAt !== null && nextDueAt <= rest.performedAt) {
      ctx.addIssue({ code: "custom", path: ["nextDueAt"], message: "NEXT_DUE_NOT_AFTER" });
      return z.NEVER;
    }
    const odometerKm = rest.odometerKm ?? null;
    const nextDueOdometerKm = rest.nextDueOdometerKm ?? null;
    if (odometerKm !== null && nextDueOdometerKm !== null && nextDueOdometerKm <= odometerKm) {
      ctx.addIssue({ code: "custom", path: ["nextDueOdometerKm"], message: "NEXT_DUE_NOT_AFTER" });
      return z.NEVER;
    }
    return {
      type: rest.type,
      performedAt: rest.performedAt,
      description: rest.description ?? null,
      vendor: rest.vendor ?? null,
      odometerKm,
      costMinor,
      currency: rest.currency,
      nextDueAt,
      nextDueOdometerKm,
    };
  });

export const clearReminderSchema = z.object({ clearNextDue: z.literal(true) }).strict();

export type CreateMaintenanceBody = z.output<typeof createMaintenanceSchema>;