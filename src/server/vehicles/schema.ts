import { z } from "zod";
import { isValidPlate, normalizePlate } from "@/lib/plate";
import { hasKeys, idField, optionalText } from "@/server/domain/fields";

const plateField = z.string().trim().max(32).transform(normalizePlate).refine(isValidPlate, { message: "INVALID_PLATE" });

const vinField = z
  .string()
  .trim()
  .max(17)
  .refine((value) => value === "" || /^[A-HJ-NPR-Z0-9]{17}$/i.test(value), { message: "INVALID_VIN" })
  .transform((value) => (value === "" ? null : value.toUpperCase()))
  .nullable();

const gpsField = z
  .string()
  .trim()
  .max(64)
  .refine((value) => !/\s/.test(value), { message: "INVALID_GPS_DEVICE" })
  .transform((value) => (value === "" ? null : value))
  .nullable();

const yearField = z
  .number()
  .int()
  .min(1950)
  .refine((value) => value <= new Date().getUTCFullYear() + 1, { message: "INVALID_YEAR" })
  .nullable();

const volumeField = z
  .number()
  .min(0)
  .max(500)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, { message: "INVALID_VOLUME" })
  .nullable();

const shape = {
  kindId: idField,
  plate: plateField,
  make: optionalText(60).optional(),
  model: optionalText(60).optional(),
  year: yearField.optional(),
  vin: vinField.optional(),
  capacityKg: z.number().int().min(1).max(100_000),
  capacityVolumeM3: volumeField.optional(),
  odometerKm: z.number().int().min(0).max(5_000_000).optional(),
  gpsDeviceId: gpsField.optional(),
  notes: optionalText(2000).optional(),
  isActive: z.boolean().optional(),
};

export const createVehicleSchema = z.object(shape).strict();
export const updateVehicleSchema = z.object(shape).partial().strict().refine(hasKeys, { message: "EMPTY_PATCH" });

export type CreateVehicleBody = z.infer<typeof createVehicleSchema>;
export type UpdateVehicleBody = z.infer<typeof updateVehicleSchema>;