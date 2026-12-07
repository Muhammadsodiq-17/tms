import { randomUUID } from "node:crypto";
import { z } from "zod";
import { buildStorageKey, type DocumentStorage } from "@/server/documents/storage";
import { ApiError, assertSameOrigin, handle, jsonResponse } from "@/server/http";
import { ownOrder, requireDriver, type DriverDeps } from "./handlers";

export const MAX_POD_BYTES = 8 * 1024 * 1024;

export interface PodDocument {
  orderId: string;
  title: string;
  fileKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedById: string;
}

export interface PodDeps extends DriverDeps {
  readonly storage: DocumentStorage;
  readonly podDocuments: {
    findByUpload(companyId: string, orderId: string, keySuffix: string): Promise<{ id: string } | null>;
    create(companyId: string, input: PodDocument): Promise<{ id: string }>;
  };
}

const TYPES = [
  { ext: "jpg", mime: "image/jpeg", magic: [0xff, 0xd8, 0xff] },
  { ext: "png", mime: "image/png", magic: [0x89, 0x50, 0x4e, 0x47] },
  { ext: "pdf", mime: "application/pdf", magic: [0x25, 0x50, 0x44, 0x46] },
] as const;

export function handlePodUpload(request: Request, deps: PodDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireDriver(request, deps);
    const length = Number(request.headers.get("content-length"));
    if (!(length > 0) || length > MAX_POD_BYTES + 64 * 1024) throw new ApiError(413, "FILE_TOO_LARGE");

    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    const uploadId = z.uuid().safeParse(form?.get("uploadId"));
    if (!(file instanceof Blob) || !uploadId.success) throw new ApiError(400, "INVALID_BODY");
    const order = await ownOrder(deps, actor, form?.get("orderId"));
    if (order.status !== "IN_TRANSIT" && order.status !== "DELIVERED") throw new ApiError(409, "ORDER_NOT_ACTIVE");
    if (file.size === 0 || file.size > MAX_POD_BYTES) throw new ApiError(413, "FILE_TOO_LARGE");

    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = TYPES.find((candidate) => candidate.magic.every((byte, index) => bytes[index] === byte));
    if (type === undefined) throw new ApiError(400, "UNSUPPORTED_FILE");

    // The client's uploadId makes retries from the offline queue idempotent.
    const id = uploadId.data.toLowerCase();
    const existing = await deps.podDocuments.findByUpload(actor.companyId, order.id, `/${id}.${type.ext}`);
    if (existing !== null) return jsonResponse({ id: existing.id });

    let key = buildStorageKey(actor.companyId, deps.now().getUTCFullYear(), id, type.ext);
    // An earlier attempt may have stored the bytes without a row; never overwrite them.
    if ((await deps.storage.get(key)) !== null) {
      key = buildStorageKey(actor.companyId, deps.now().getUTCFullYear(), randomUUID(), type.ext);
    }
    await deps.storage.put(key, bytes);
    try {
      const created = await deps.podDocuments.create(actor.companyId, {
        orderId: order.id,
        title: `POD ${order.number}`,
        fileKey: key,
        fileName: `pod.${type.ext}`,
        mimeType: type.mime,
        sizeBytes: bytes.byteLength,
        uploadedById: actor.userId,
      });
      return jsonResponse({ id: created.id }, 201);
    } catch (error) {
      await deps.storage.delete(key);
      throw error;
    }
  });
}