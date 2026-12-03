import { DocumentType } from "@prisma/client";
import { z } from "zod";
import { hasKeys, idField, optionalDate, optionalText } from "@/server/domain/fields";
import { ApiError, zEnum } from "@/server/http";
import type { DocumentLinks } from "./ports";

const boolText = z.enum(["true", "false"]).transform((value) => value === "true");

/**
 * Text fields of the multipart upload. No companyId, fileKey, qrToken or uploadedById: the
 * company comes from the session and the rest is generated on the server. Unknown keys fail.
 */
export const uploadFieldsSchema = z
  .object({
    type: zEnum(Object.values(DocumentType)),
    title: z.string().trim().min(2).max(120),
    expiresAt: optionalDate.optional(),
    required: boolText.optional(),
    notes: optionalText(1000).optional(),
    orderId: idField.optional(),
    vehicleId: idField.optional(),
    driverId: idField.optional(),
    clientId: idField.optional(),
  })
  .strict();
export type UploadFields = z.output<typeof uploadFieldsSchema>;

export const updateDocumentSchema = z
  .object({
    title: z.string().trim().min(2).max(120).optional(),
    expiresAt: optionalDate.optional(),
    required: z.boolean().optional(),
    notes: optionalText(1000).optional(),
  })
  .strict()
  .refine(hasKeys, { message: "EMPTY_PATCH" });
export type UpdateDocumentBody = z.output<typeof updateDocumentSchema>;

export function linksOf(fields: UploadFields): DocumentLinks {
  return {
    orderId: fields.orderId ?? null,
    vehicleId: fields.vehicleId ?? null,
    driverId: fields.driverId ?? null,
    clientId: fields.clientId ?? null,
  };
}

/** Reads every text field of a multipart body; a second value for the same key or a file in a text field is refused. */
export function textFieldsOf(form: FormData): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of form.entries()) {
    if (key === "file") continue;
    if (typeof value !== "string" || key in result) throw new ApiError(400, "VALIDATION_FAILED");
    result[key] = value;
  }
  return result;
}

const listSchema = z.object({
  q: z.string().trim().max(100).optional(),
  type: zEnum(Object.values(DocumentType)).optional(),
  orderId: idField.optional(),
  vehicleId: idField.optional(),
  driverId: idField.optional(),
  clientId: idField.optional(),
  expiry: z.enum(["expired", "soon"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).max(100_000).optional(),
});

export interface ParsedListParams extends DocumentLinks {
  q: string | null;
  type: DocumentType | null;
  expiry: "expired" | "soon" | null;
  limit: number;
  offset: number;
}

/** Empty parameters (a form sends `type=`) count as not given. */
export function parseDocumentListParams(params: URLSearchParams): ParsedListParams {
  const read = (name: string): string | undefined => {
    const value = params.get(name);
    return value === null || value === "" ? undefined : value;
  };
  const parsed = listSchema.parse({
    q: read("q"),
    type: read("type"),
    orderId: read("orderId"),
    vehicleId: read("vehicleId"),
    driverId: read("driverId"),
    clientId: read("clientId"),
    expiry: read("expiry"),
    limit: read("limit"),
    offset: read("offset"),
  });
  return {
    q: parsed.q ?? null,
    type: parsed.type ?? null,
    orderId: parsed.orderId ?? null,
    vehicleId: parsed.vehicleId ?? null,
    driverId: parsed.driverId ?? null,
    clientId: parsed.clientId ?? null,
    expiry: parsed.expiry ?? null,
    limit: parsed.limit ?? 50,
    offset: parsed.offset ?? 0,
  };
}
