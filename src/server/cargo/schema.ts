import { z } from "zod";
import { hasKeys, idField, optionalText } from "@/server/domain/fields";
import { KIND_CODE_PATTERN } from "@/server/vehicle-kinds/schema";

const shape = {
  name: z.string().trim().min(2).max(80),
  nameRu: optionalText(80).optional(),
  nameEn: optionalText(80).optional(),
  isUnrestricted: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
  isActive: z.boolean().optional(),
};

export const createCategorySchema = z
  .object({ ...shape, code: z.string().trim().toUpperCase().regex(KIND_CODE_PATTERN, "INVALID_CODE").optional() })
  .strict();
// The code is fixed after creation.
export const updateCategorySchema = z.object(shape).partial().strict().refine(hasKeys, { message: "EMPTY_PATCH" });

const cellSchema = z.object({ categoryId: idField, kindId: idField, allowed: z.boolean() }).strict();

export const updateRulesSchema = z.union([
  z.object({ changes: z.array(cellSchema).min(1).max(2000) }).strict(),
  z.object({ reset: z.literal("defaults") }).strict(),
]);

export type CreateCategoryBody = z.infer<typeof createCategorySchema>;
export type UpdateCategoryBody = z.infer<typeof updateCategorySchema>;