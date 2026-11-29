import { z } from "zod";
import { normalizePhone } from "@/lib/phone";

/** +998 numbers in any format, or another country's E.164 number. */
export function normalizeContactPhone(input: string): string | null {
  const local = normalizePhone(input);
  if (local !== null) return local;
  const compact = input.replace(/[\s().-]/g, "");
  return /^\+[1-9][0-9]{7,14}$/.test(compact) ? compact : null;
}

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export const isoDay = (date: Date | null): string | null => (date === null ? null : date.toISOString().slice(0, 10));

export function hasKeys(value: object): boolean {
  return Object.values(value).some((entry) => entry !== undefined);
}

export const idField = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/** Empty text means "no value" (null). */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === "" ? null : value))
    .nullable();

export const requiredPhone = z
  .string()
  .trim()
  .max(32)
  .refine((value) => normalizeContactPhone(value) !== null, { message: "INVALID_PHONE" })
  .transform((value) => normalizeContactPhone(value) ?? "");

export const optionalPhone = z
  .string()
  .trim()
  .max(32)
  .refine((value) => value === "" || normalizeContactPhone(value) !== null, { message: "INVALID_PHONE" })
  .transform((value) => (value === "" ? null : normalizeContactPhone(value)))
  .nullable();

export const optionalEmail = z
  .string()
  .trim()
  .max(254)
  .refine((value) => value === "" || z.email().safeParse(value).success, { message: "INVALID_EMAIL" })
  .transform((value) => (value === "" ? null : value.toLowerCase()))
  .nullable();

/** "YYYY-MM-DD" -> Date at 00:00 UTC. */
export const optionalDate = z
  .string()
  .trim()
  .refine((value) => value === "" || isIsoDate(value), { message: "INVALID_DATE" })
  .transform((value) => (value === "" ? null : new Date(`${value}T00:00:00.000Z`)))
  .nullable();