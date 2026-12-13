import { requirePermission, type AuthContext } from "@/server/auth/guards";
import { notFound, parseId } from "@/server/domain/http";
import { ApiError, assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import { MAX_UPLOAD_BYTES, asciiDownloadName } from "./file-check";
import type { DocumentsActor, DocumentsDeps, VerifyDeps } from "./ports";
import { parseDocumentListParams, textFieldsOf, updateDocumentSchema, uploadFieldsSchema } from "./schema";
import {
  buildOrderPdf, deleteDocument, getDocument, listDocuments, readDocumentFile, updateDocument, uploadDocument,
  type DocumentView, type OrderPdfKind,
} from "./service";
import { lookupPublicView } from "./verify";
import { requireWritable } from "@/server/plans/writable";

/** Room for the multipart envelope around a file of MAX_UPLOAD_BYTES. */
const ENVELOPE_BYTES = 256 * 1024;

const isoDay = (date: Date | null): string | null => (date === null ? null : date.toISOString().slice(0, 10));

/** What staff see. No fileKey, companyId or uploader id ever leaves the server. */
export function documentJson(view: DocumentView) {
  const record = view.record;
  return {
    id: record.id,
    type: record.type,
    title: record.title,
    fileName: record.fileName,
    mimeType: record.mimeType,
    sizeBytes: record.sizeBytes,
    expiresAt: isoDay(record.expiresAt),
    expiry: view.expiry,
    required: record.required,
    orderId: record.orderId,
    vehicleId: record.vehicleId,
    driverId: record.driverId,
    clientId: record.clientId,
    notes: record.notes,
    qrToken: record.qrToken,
    verifyPath: `/verify/${record.qrToken}`,
    createdAt: record.createdAt.toISOString(),
  };
}

async function resolveActor(deps: DocumentsDeps, ctx: AuthContext): Promise<DocumentsActor> {
  const driver = ctx.role === "DRIVER" ? await deps.drivers.findByUserId(ctx.companyId, ctx.userId) : null;
  return { companyId: ctx.companyId, userId: ctx.userId, role: ctx.role, driverId: driver === null ? null : driver.id };
}

/** DOCUMENTS VIEW. Drivers pass here and are then limited to documents linked to their own profile. */
export async function requireDocsViewer(request: Request, deps: DocumentsDeps): Promise<DocumentsActor> {
  return resolveActor(deps, await requirePermission("DOCUMENTS", "VIEW")(request, deps));
}

/** DOCUMENTS EDIT or DELETE, and never a driver, whatever the matrix says. */
async function requireDocsStaff(request: Request, deps: DocumentsDeps, action: "EDIT" | "DELETE"): Promise<DocumentsActor> {
  const ctx = await requirePermission("DOCUMENTS", action)(request, deps);
  await requireWritable(request, deps, ctx);
  if (ctx.role === "DRIVER") throw new ApiError(403, "FORBIDDEN");
  return resolveActor(deps, ctx);
}

/** Draft PDFs show order data, so they need DOCUMENTS VIEW and ORDERS VIEW, and never a driver. */
async function requirePdfAccess(request: Request, deps: DocumentsDeps): Promise<DocumentsActor> {
  const ctx = await requirePermission("DOCUMENTS", "VIEW")(request, deps);
  if (ctx.role === "DRIVER" || !(await deps.engine.can(ctx.companyId, ctx.role, "ORDERS", "VIEW"))) throw new ApiError(403, "FORBIDDEN");
  return resolveActor(deps, ctx);
}

export function handleListDocuments(request: Request, deps: DocumentsDeps): Promise<Response> {
  return handle(async () => {
    const actor = await requireDocsViewer(request, deps);
    const page = await listDocuments(deps, actor, parseDocumentListParams(new URL(request.url).searchParams));
    return jsonResponse({ items: page.items.map(documentJson), total: page.total });
  });
}

export function handleUploadDocument(request: Request, deps: DocumentsDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireDocsStaff(request, deps, "EDIT");

    const declaredLength = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(declaredLength) && declaredLength > MAX_UPLOAD_BYTES + ENVELOPE_BYTES) throw new ApiError(413, "FILE_TOO_LARGE");
    if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("multipart/form-data")) {
      throw new ApiError(415, "UNSUPPORTED_MEDIA_TYPE");
    }

    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new ApiError(400, "INVALID_FORM");
    }
    const files = form.getAll("file");
    const file = files[0];
    if (files.length !== 1 || !(file instanceof File)) throw new ApiError(400, "FILE_REQUIRED");
    if (file.size > MAX_UPLOAD_BYTES) throw new ApiError(413, "FILE_TOO_LARGE");

    const fields = uploadFieldsSchema.parse(textFieldsOf(form));
    const view = await uploadDocument(deps, actor, { bytes: new Uint8Array(await file.arrayBuffer()), declaredName: file.name, fields });
    return jsonResponse({ document: documentJson(view) }, 201);
  });
}

export function handleGetDocument(request: Request, deps: DocumentsDeps, id: string): Promise<Response> {
  return handle(async () => {
    const actor = await requireDocsViewer(request, deps);
    return jsonResponse({ document: documentJson(await getDocument(deps, actor, parseId(id))) });
  });
}

export function handleUpdateDocument(request: Request, deps: DocumentsDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireDocsStaff(request, deps, "EDIT");
    const recordId = parseId(id);
    const body = await readJson(request, updateDocumentSchema);
    return jsonResponse({ document: documentJson(await updateDocument(deps, actor, recordId, body)) });
  });
}

export function handleDeleteDocument(request: Request, deps: DocumentsDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireDocsStaff(request, deps, "DELETE");
    await deleteDocument(deps, actor, parseId(id));
    return jsonResponse({ ok: true });
  });
}

const FILE_HEADERS = {
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; sandbox",
} as const;

export function handleDownloadDocument(request: Request, deps: DocumentsDeps, id: string): Promise<Response> {
  return handle(async () => {
    const actor = await requireDocsViewer(request, deps);
    const { record, bytes } = await readDocumentFile(deps, actor, parseId(id));
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        ...FILE_HEADERS,
        "content-type": record.mimeType,
        "content-length": String(bytes.length),
        "content-disposition": `attachment; filename="${asciiDownloadName(record.fileName)}"`,
      },
    });
  });
}

export function handleOrderPdf(request: Request, deps: DocumentsDeps, orderId: string, kind: OrderPdfKind): Promise<Response> {
  return handle(async () => {
    const actor = await requirePdfAccess(request, deps);
    const { bytes, fileName } = await buildOrderPdf(deps, actor, parseId(orderId), kind);
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        ...FILE_HEADERS,
        "content-type": "application/pdf",
        "content-length": String(bytes.length),
        "content-disposition": `attachment; filename="${fileName}"`,
      },
    });
  });
}

/** Public, no session. Returns type, number, validity and company name, nothing else. */
export function handlePublicVerify(_request: Request, deps: VerifyDeps, qrToken: string): Promise<Response> {
  return handle(async () => {
    const view = await lookupPublicView(deps, qrToken);
    if (view === null) throw notFound();
    return jsonResponse({ document: view }, 200, { "x-robots-tag": "noindex, nofollow", "referrer-policy": "no-referrer" });
  });
}
