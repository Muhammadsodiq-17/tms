import { z } from "zod";
import { hasKeys, idField, optionalDate, optionalText, requiredPhone } from "@/server/domain/fields";

const shape = {
  fullName: z.string().trim().min(2).max(120),
  phone: requiredPhone,
  licenseNumber: optionalText(40).optional(),
  licenseExpiresAt: optionalDate.optional(),
  hireDate: optionalDate.optional(),
  userId: idField.nullable().optional(),
  notes: optionalText(2000).optional(),
  isActive: z.boolean().optional(),
};

export const createDriverSchema = z.object(shape).strict();
export const updateDriverSchema = z.object(shape).partial().strict().refine(hasKeys, { message: "EMPTY_PATCH" });

export type CreateDriverBody = z.infer<typeof createDriverSchema>;
export type UpdateDriverBody = z.infer<typeof updateDriverSchema>;