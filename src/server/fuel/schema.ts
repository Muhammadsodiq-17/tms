import { z } from "zod";
import { CURRENCIES, tryParseMinor } from "@/lib/money";
import { idField, isIsoDate, optionalText } from "@/server/domain/fields";
import { zEnum } from "@/server/http";

const MAX_TOTAL_MINOR = 1_000_000_000_000_000n;

function toCenti(value: string): number {
  const [whole = "0", fraction = ""] = value.split(/[.,]/);
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

/** Text such as "120" or "120,5", turned into hundredths of a litre without float arithmetic. */
const litersField = z
  .string()
  .trim()
  .regex(/^\d{1,5}(?:[.,]\d{1,2})?$/, "INVALID_LITERS")
  .transform(toCenti)
  .refine((value) => value > 0, { message: "INVALID_LITERS" });

const filledAtField = z
  .string()
  .trim()
  .refine(isIsoDate, { message: "INVALID_DATE" })
  .transform((value) => new Date(`${value}T00:00:00.000Z`));

const booleanField = z.union([z.boolean(), z.enum(["true", "false"]).transform((value) => value === "true")]);

export const createFuelSchema = z
  .object({
    liters: litersField,
    total: z.string().trim().max(32),
    currency: zEnum(CURRENCIES),
    filledAt: filledAtField,
    odometerKm: z.number().int().min(0).max(5_000_000).nullable().optional(),
    station: optionalText(120).optional(),
    fullTank: booleanField.optional(),
    driverId: idField.nullable().optional(),
  })
  .strict()
  .transform(({ total, liters, ...rest }, ctx) => {
    const totalMinor = tryParseMinor(total, rest.currency);
    if (totalMinor === null || totalMinor <= 0n || totalMinor > MAX_TOTAL_MINOR) {
      ctx.addIssue({ code: "custom", path: ["total"], message: "INVALID_AMOUNT" });
      return z.NEVER;
    }
    return { ...rest, litersCenti: liters, totalMinor };
  });

export const anomalySettingSchema = z.object({ percent: z.number().int().min(5).max(200) }).strict();

export type CreateFuelBody = z.output<typeof createFuelSchema>;
