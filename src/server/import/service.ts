import { createOrderSchema } from "@/server/orders/schema";
import { notFound } from "@/server/domain/http";
import { ApiError } from "@/server/http";
import type { OrderFields, OrdersActor, OrdersDeps, RowError } from "@/server/orders/ports";
import { readOrdersWorkbook, validateImportRows, type PreviewRow } from "./orders-excel";

const JOB_TTL_MS = 24 * 3_600_000;

export interface PreviewResult {
  jobId: string;
  fileName: string;
  total: number;
  valid: number;
  invalid: number;
  errors: RowError[];
  rows: PreviewRow[];
}

/** Parses and validates the file, then keeps the valid rows in an ImportJob. Nothing is created yet. */
export async function previewImport(
  deps: OrdersDeps,
  actor: OrdersActor,
  file: { name: string; bytes: Uint8Array },
): Promise<PreviewResult> {
  if (!/\.xlsx$/i.test(file.name)) throw new ApiError(400, "IMPORT_INVALID_FILE");
  const raw = await readOrdersWorkbook(file.bytes);
  const lookups = await deps.imports.lookups(actor.companyId);
  const result = validateImportRows(raw, lookups);
  const invalid = new Set(result.errors.map((error) => error.row)).size;
  const job = await deps.imports.createJob(actor.companyId, {
    fileName: file.name.slice(0, 200),
    totalRows: result.total,
    failedRows: invalid,
    errors: result.errors,
    rows: result.valid,
    actorId: actor.userId,
  });
  return { jobId: job.id, fileName: job.fileName, total: result.total, valid: result.valid.length, invalid, errors: result.errors, rows: result.preview };
}

/**
 * Creates the orders of a previewed job in one transaction. With errors in the file nothing is created
 * unless `skipInvalid` is set, which imports only the valid rows. A job can be committed once, within 24 hours.
 */
export async function commitImport(
  deps: OrdersDeps,
  actor: OrdersActor,
  jobId: string,
  options: { skipInvalid: boolean },
): Promise<{ created: number }> {
  const job = await deps.imports.findJob(actor.companyId, jobId);
  if (job === null) throw notFound();
  if (job.status !== "PENDING") throw new ApiError(409, "IMPORT_NOT_PENDING", { status: job.status });
  if (deps.now().getTime() - job.createdAt.getTime() > JOB_TTL_MS) throw new ApiError(409, "IMPORT_EXPIRED");
  if (job.failedRows > 0 && !options.skipInvalid) throw new ApiError(409, "IMPORT_HAS_ERRORS", { invalid: job.failedRows });
  if (job.rows.length === 0) throw new ApiError(409, "IMPORT_EMPTY");
  if (!(await deps.imports.claimJob(actor.companyId, jobId))) throw new ApiError(409, "IMPORT_NOT_PENDING");

  let fields: OrderFields[];
  try {
    fields = job.rows.map((row) => createOrderSchema.parse(row.data));
  } catch {
    await deps.imports.failJob(actor.companyId, jobId, [{ row: 0, field: "row", code: "INVALID_VALUE" }]);
    throw new ApiError(409, "IMPORT_STALE");
  }

  try {
    return await deps.imports.commitJob(actor.companyId, jobId, fields, actor.userId, {
      companyId: actor.companyId,
      actorId: actor.userId,
      actorRole: actor.role,
      action: "orders.import",
      entityType: "ImportJob",
      entityId: jobId,
      after: { created: fields.length, skipped: job.failedRows },
      ip: null,
      userAgent: null,
    });
  } catch (error) {
    await deps.imports.failJob(actor.companyId, jobId, [{ row: 0, field: "row", code: error instanceof ApiError ? error.code : "INTERNAL" }]);
    throw error;
  }
}