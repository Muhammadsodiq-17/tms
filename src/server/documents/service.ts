import type { DocumentType } from "@prisma/client";
import type { Page } from "@/server/domain/ports";
import { notFound } from "@/server/domain/http";
import { ApiError } from "@/server/http";
import { inspectUpload, safeDisplayName } from "./file-check";
import { buildCmrPdf } from "./pdf-cmr";
import { buildTtnPdf } from "./pdf-ttn";
import type { DocumentLinks, DocumentPatch, DocumentRecord, DocumentsActor, DocumentsDeps, DocumentsReader, OrderChoice } from "./ports";
import { linksOf, type ParsedListParams, type UploadFields } from "./schema";
import { buildStorageKey } from "./storage";
import { isExpiredAt } from "./verify";

const DAY_MS = 86_400_000;

export type ExpiryState = "none" | "ok" | "soon" | "expired";

export function expiryState(expiresAt: Date | null, now: Date, warnDays: number): ExpiryState {
  if (expiresAt === null) return "none";
  if (isExpiredAt(expiresAt, now)) return "expired";
  return expiresAt.getTime() - now.getTime() <= warnDays * DAY_MS ? "soon" : "ok";
}

const startOfUtcDay = (date: Date): Date => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

/** Documents that describe a vehicle or a driver need that owner; CMR and TTN need their order (the public page shows its number). */
export function linkRuleIssue(type: DocumentType, links: DocumentLinks): { path: string; message: string } | null {
  if (type === "DRIVER_LICENSE" && links.driverId === null) return { path: "driverId", message: "REQUIRED" };
  if ((type === "VEHICLE_REGISTRATION" || type === "INSURANCE") && links.vehicleId === null) return { path: "vehicleId", message: "REQUIRED" };
  if ((type === "CMR" || type === "TTN") && links.orderId === null) return { path: "orderId", message: "REQUIRED" };
  return null;
}

function assertDriverMayRead(actor: DocumentsReader, record: DocumentRecord): void {
  if (actor.role === "DRIVER" && (actor.driverId === null || record.driverId !== actor.driverId)) throw notFound();
}

export interface UploadInput {
  bytes: Uint8Array;
  declaredName: string;
  fields: UploadFields;
}

export interface DocumentView {
  record: DocumentRecord;
  expiry: ExpiryState;
}

export async function uploadDocument(deps: DocumentsDeps, actor: DocumentsActor, input: UploadInput): Promise<DocumentView> {
  const check = inspectUpload(input.bytes);
  if (!check.ok) {
    const status = check.code === "FILE_TOO_LARGE" ? 413 : check.code === "UNSUPPORTED_FILE_TYPE" ? 415 : 400;
    throw new ApiError(status, check.code);
  }

  const links = linksOf(input.fields);
  const issue = linkRuleIssue(input.fields.type, links);
  if (issue !== null) throw new ApiError(400, "VALIDATION_FAILED", { issues: [issue] });

  const linkCheck = await deps.files.checkLinks(actor.companyId, links);
  if (!linkCheck.orderOk) throw new ApiError(404, "ORDER_NOT_FOUND");
  if (!linkCheck.vehicleOk) throw new ApiError(404, "VEHICLE_NOT_FOUND");
  if (!linkCheck.driverOk) throw new ApiError(404, "DRIVER_NOT_FOUND");
  if (!linkCheck.clientOk) throw new ApiError(404, "CLIENT_NOT_FOUND");

  const fileKey = buildStorageKey(actor.companyId, deps.now().getUTCFullYear(), deps.randomUuid(), check.ext);
  await deps.storage.put(fileKey, input.bytes);
  try {
    const record = await deps.files.create(actor.companyId, {
      ...links,
      type: input.fields.type,
      title: input.fields.title,
      fileKey,
      fileName: safeDisplayName(input.declaredName, check.ext),
      mimeType: check.mime,
      sizeBytes: input.bytes.length,
      expiresAt: input.fields.expiresAt ?? null,
      required: input.fields.required ?? false,
      qrToken: deps.randomUuid(),
      uploadedById: actor.userId,
      notes: input.fields.notes ?? null,
    });
    const warnDays = await deps.documents.warnDays(actor.companyId);
    return { record, expiry: expiryState(record.expiresAt, deps.now(), warnDays) };
  } catch (error) {
    await deps.storage.delete(fileKey).catch(() => undefined);
    throw error;
  }
}

export async function listDocuments(deps: DocumentsDeps, actor: DocumentsReader, params: ParsedListParams): Promise<Page<DocumentView>> {
  if (actor.role === "DRIVER" && actor.driverId === null) return { items: [], total: 0 };
  const now = deps.now();
  const warnDays = await deps.documents.warnDays(actor.companyId);
  const today = startOfUtcDay(now);
  const page = await deps.files.list(actor.companyId, {
    ...params,
    today,
    soonUntil: new Date(today.getTime() + warnDays * DAY_MS),
    onlyDriverId: actor.role === "DRIVER" ? actor.driverId : null,
  });
  return { items: page.items.map((record) => ({ record, expiry: expiryState(record.expiresAt, now, warnDays) })), total: page.total };
}

export async function getDocument(deps: DocumentsDeps, actor: DocumentsReader, id: string): Promise<DocumentView> {
  const record = await deps.files.find(actor.companyId, id);
  if (record === null) throw notFound();
  assertDriverMayRead(actor, record);
  const warnDays = await deps.documents.warnDays(actor.companyId);
  return { record, expiry: expiryState(record.expiresAt, deps.now(), warnDays) };
}

export async function updateDocument(deps: DocumentsDeps, actor: DocumentsActor, id: string, patch: DocumentPatch): Promise<DocumentView> {
  const updated = await deps.files.update(actor.companyId, id, patch);
  if (updated === null) throw notFound();
  const warnDays = await deps.documents.warnDays(actor.companyId);
  return { record: updated, expiry: expiryState(updated.expiresAt, deps.now(), warnDays) };
}

export async function deleteDocument(deps: DocumentsDeps, actor: DocumentsActor, id: string): Promise<void> {
  if (!(await deps.files.softDelete(actor.companyId, id, deps.now()))) throw notFound();
}

export async function readDocumentFile(
  deps: DocumentsDeps,
  actor: DocumentsActor,
  id: string,
): Promise<{ record: DocumentRecord; bytes: Uint8Array }> {
  const { record } = await getDocument(deps, actor, id);
  const bytes = await deps.storage.get(record.fileKey);
  if (bytes === null) throw new ApiError(404, "FILE_MISSING");
  return { record, bytes };
}

export type OrderPdfKind = "ttn" | "cmr";

export async function buildOrderPdf(
  deps: DocumentsDeps,
  actor: DocumentsActor,
  orderId: string,
  kind: OrderPdfKind,
): Promise<{ bytes: Uint8Array; fileName: string }> {
  const data = await deps.files.orderForPdf(actor.companyId, orderId);
  if (data === null) throw notFound();
  if (data.order.status === "CANCELLED") throw new ApiError(409, "ORDER_CANCELLED");
  if (kind === "cmr" && data.order.type !== "INTERNATIONAL") throw new ApiError(409, "CMR_ONLY_INTERNATIONAL");
  const generatedAt = deps.now();
  const bytes = kind === "ttn" ? await buildTtnPdf(data, generatedAt) : await buildCmrPdf(data, generatedAt);
  const safeNumber = data.order.number.replace(/[^A-Za-z0-9-]+/g, "_");
  return { bytes, fileName: `${kind.toUpperCase()}-draft-${safeNumber}.pdf` };
}

export function listRecentOrders(deps: DocumentsDeps, companyId: string, limit: number): Promise<OrderChoice[]> {
  return deps.files.recentOrders(companyId, limit);
}
