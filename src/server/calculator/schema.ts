import { z } from "zod";
import { CURRENCIES } from "@/lib/money";
import { hasKeys, idField, isIsoDate, optionalDate, optionalText } from "@/server/domain/fields";
import { zEnum } from "@/server/http";

const isoDate = z.string().trim().refine(isIsoDate, { message: "INVALID_DATE" });
const currency = zEnum(CURRENCIES);

/** Minor-unit amounts travel as decimal strings. Zero is allowed: a card may have no base, per-km or per-kg part. */
export const minorField = z
  .string()
  .trim()
  .regex(/^(?:0|[1-9][0-9]{0,17})$/, { message: "INVALID_AMOUNT" })
  .transform((value) => BigInt(value));

const countryField = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{2}$/, { message: "INVALID_COUNTRY" })
  .transform((value) => value.toUpperCase());

const cityField = optionalText(80);

// ───── Rate cards ─────

const cardFields = {
  name: z.string().trim().min(1).max(120),
  clientId: idField.nullable().optional(),
  cargoCategoryId: idField.nullable().optional(),
  vehicleKindId: idField.nullable().optional(),
  originCountry: countryField.optional(),
  originCity: cityField.optional(),
  destinationCountry: countryField.optional(),
  destinationCity: cityField.optional(),
  basePriceMinor: minorField.optional(),
  pricePerKmMinor: minorField.optional(),
  pricePerKgMinor: minorField.optional(),
  minPriceMinor: minorField.optional(),
  validFrom: optionalDate.optional(),
  validTo: optionalDate.optional(),
  isActive: z.boolean().optional(),
};

export const createRateCardSchema = z.strictObject({
  ...cardFields,
  currency,
});

/** The currency is fixed when the card is created: changing it would silently reinterpret every amount. */
export const updateRateCardSchema = z
  .strictObject({
    ...cardFields,
    name: cardFields.name.optional(),
  })
  .refine(hasKeys, { message: "EMPTY_PATCH" });

export type CreateRateCardFields = z.output<typeof createRateCardSchema>;
export type UpdateRateCardFields = z.output<typeof updateRateCardSchema>;

// ───── Estimate ─────

const pointSchema = z.strictObject({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

/** "12.5" -> 12 500 m. At most 3 decimals, so it converts to whole metres exactly. */
const kmField = z
  .string()
  .trim()
  .regex(/^[0-9]{1,6}(?:\.[0-9]{1,3})?$/, { message: "INVALID_DISTANCE" });

export function kmToMeters(km: string): number {
  const [whole = "0", fraction = ""] = km.split(".");
  return Number(whole) * 1000 + Number(fraction.padEnd(3, "0"));
}

/** Either two points (the routing provider measures them) or a manual distance, never both and never neither. */
function hasOneDistanceSource(value: { distanceKm?: string; origin?: unknown; destination?: unknown }): boolean {
  if (value.distanceKm !== undefined) return value.origin === undefined && value.destination === undefined;
  return value.origin !== undefined && value.destination !== undefined;
}

export const estimateSchema = z
  .strictObject({
    weightKg: z.number().int().min(1).max(100_000_000),
    distanceKm: kmField.optional(),
    origin: pointSchema.optional(),
    destination: pointSchema.optional(),
    clientId: idField.nullable().optional(),
    cargoCategoryId: idField.nullable().optional(),
    vehicleKindId: idField.nullable().optional(),
    originCountry: countryField.optional(),
    originCity: cityField.optional(),
    destinationCountry: countryField.optional(),
    destinationCity: cityField.optional(),
    /** Only cards in this currency compete. Nothing is ever converted. */
    currency: currency.optional(),
    /** The day the price is for; defaults to today (UTC). */
    date: isoDate.optional(),
  })
  .refine(hasOneDistanceSource, { message: "INVALID_DISTANCE_SOURCE", path: ["distanceKm"] });

export type EstimateFields = z.output<typeof estimateSchema>;