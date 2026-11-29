import { z } from "zod";
import { ApiError } from "@/server/http";
import type { DeleteResult, ListQuery } from "./ports";

export const notFound = (): ApiError => new ApiError(404, "NOT_FOUND");

/** A malformed id can never match a record, so it is simply "not found". */
export function parseId(value: string): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(value)) throw notFound();
  return value;
}

export function assertDeleted(result: DeleteResult): void {
  if (result === "not_found") throw notFound();
  if (result === "in_use") throw new ApiError(409, "IN_USE");
}

const listSchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(["active", "archived", "all"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).max(100_000).optional(),
});

export function parseListQuery(request: Request): ListQuery {
  const params = new URL(request.url).searchParams;
  const parsed = listSchema.parse({
    q: params.get("q") ?? undefined,
    status: params.get("status") ?? undefined,
    limit: params.get("limit") ?? undefined,
    offset: params.get("offset") ?? undefined,
  });
  return {
    q: parsed.q === undefined || parsed.q === "" ? null : parsed.q,
    status: parsed.status ?? "active",
    limit: parsed.limit ?? 50,
    offset: parsed.offset ?? 0,
  };
}

export function parseOptionalId(request: Request, name: string): string | null {
  const value = new URL(request.url).searchParams.get(name);
  if (value === null || value === "") return null;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(value)) throw new ApiError(400, "VALIDATION_FAILED");
  return value;
}