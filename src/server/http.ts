import { ZodError, z } from "zod";
import { normalizePhone } from "@/lib/phone";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Readonly<Record<string, unknown>>;

  constructor(status: number, code: string, details: Record<string, unknown> = {}) {
    super(code);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function jsonResponse(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

export function errorResponse(error: unknown): Response {
  if (error instanceof ApiError) {
    const retryAfter = error.details.retryAfterSeconds;
    return jsonResponse(
      { error: { code: error.code, ...error.details } },
      error.status,
      typeof retryAfter === "number" ? { "retry-after": String(retryAfter) } : {},
    );
  }
  if (error instanceof ZodError) {
    return jsonResponse(
      {
        error: {
          code: "VALIDATION_FAILED",
          issues: error.issues.map((issue) => ({ path: issue.path.map(String).join("."), message: issue.message })),
        },
      },
      400,
    );
  }
  console.error("[api] unexpected error:", error instanceof Error ? error.message : "unknown");
  return jsonResponse({ error: { code: "INTERNAL" } }, 500);
}

export async function handle(action: () => Promise<Response>): Promise<Response> {
  try {
    return await action();
  } catch (error) {
    return errorResponse(error);
  }
}

const MAX_BODY_CHARS = 65_536;

export async function readJson<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    throw new ApiError(415, "UNSUPPORTED_MEDIA_TYPE");
  }
  const text = await request.text();
  if (text.length > MAX_BODY_CHARS) throw new ApiError(413, "BODY_TOO_LARGE");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ApiError(400, "INVALID_JSON");
  }
  return schema.parse(raw);
}

/** Uses the first X-Forwarded-For hop, so the app must run behind a proxy that sets it. */
export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  if (first !== undefined && first !== "") return first;
  const real = request.headers.get("x-real-ip")?.trim();
  return real !== undefined && real !== "" ? real : "unknown";
}

export function getRequestMeta(request: Request): { ip: string | null; userAgent: string | null } {
  const ip = getClientIp(request);
  return { ip: ip === "unknown" ? null : ip, userAgent: request.headers.get("user-agent") };
}

/** Browsers always send Origin on cross-site POST/PUT; reject when it is not our own origin. */
export function assertSameOrigin(request: Request, appUrl: string): void {
  if (request.method === "GET" || request.method === "HEAD") return;
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== new URL(appUrl).origin) {
    throw new ApiError(403, "BAD_ORIGIN");
  }
}

export function zEnum<T extends string>(values: readonly T[]): z.ZodType<T> {
  return z.custom<T>((value) => typeof value === "string" && (values as readonly string[]).includes(value), {
    message: "INVALID_ENUM",
  });
}

/** Accepts any +998 format and outputs E.164. */
export const phoneField = z
  .string()
  .max(32)
  .refine((value) => normalizePhone(value) !== null, { message: "INVALID_PHONE" })
  .transform((value) => normalizePhone(value) ?? "");