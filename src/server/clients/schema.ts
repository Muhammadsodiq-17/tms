import { z } from "zod";
import { hasKeys, optionalEmail, optionalPhone, optionalText } from "@/server/domain/fields";

const tinField = z
  .string()
  .trim()
  .max(20)
  .refine((value) => /^[A-Za-z0-9-]*$/.test(value), { message: "INVALID_TIN" })
  .transform((value) => (value === "" ? null : value.toUpperCase()))
  .nullable();

const shape = {
  name: z.string().trim().min(2).max(160),
  legalName: optionalText(200).optional(),
  tin: tinField.optional(),
  contactPerson: optionalText(120).optional(),
  phone: optionalPhone.optional(),
  email: optionalEmail.optional(),
  address: optionalText(300).optional(),
  city: optionalText(80).optional(),
  country: z
    .string()
    .trim()
    .length(2)
    .transform((value) => value.toUpperCase())
    .optional(),
  notes: optionalText(2000).optional(),
  isActive: z.boolean().optional(),
};

// No companyId anywhere: the company always comes from the session.
export const createClientSchema = z.object(shape).strict();
export const updateClientSchema = z.object(shape).partial().strict().refine(hasKeys, { message: "EMPTY_PATCH" });

export type CreateClientBody = z.infer<typeof createClientSchema>;
export type UpdateClientBody = z.infer<typeof updateClientSchema>;