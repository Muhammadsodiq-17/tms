import { z } from "zod";
import { hasKeys, optionalText } from "@/server/domain/fields";

export const KIND_CODE_PATTERN = /^[A-Z][A-Z0-9_]{1,39}$/;

/** "Sovutgichli transport" -> "SOVUTGICHLI_TRANSPORT". Empty when the name has no Latin letters or digits. */
export function deriveKindCode(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
}

const shape = {
  name: z.string().trim().min(2).max(80),
  nameRu: optionalText(80).optional(),
  nameEn: optionalText(80).optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
  isActive: z.boolean().optional(),
};

export const createKindSchema = z
  .object({ ...shape, code: z.string().trim().toUpperCase().regex(KIND_CODE_PATTERN, "INVALID_CODE").optional() })
  .strict();
// The code is fixed after creation, so it is not part of the update schema.
export const updateKindSchema = z.object(shape).partial().strict().refine(hasKeys, { message: "EMPTY_PATCH" });

export type CreateKindBody = z.infer<typeof createKindSchema>;
export type UpdateKindBody = z.infer<typeof updateKindSchema>;