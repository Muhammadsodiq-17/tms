import { z } from "zod";
import { idField } from "@/server/domain/fields";
import { ApiError, assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import { requireOrdersEditor } from "@/server/orders/handlers";
import type { OrdersDeps } from "@/server/orders/ports";
import { MAX_IMPORT_BYTES, MAX_IMPORT_ROWS, buildOrdersTemplate } from "./orders-excel";
import { commitImport, previewImport } from "./service";

const commitSchema = z.object({ jobId: idField, skipInvalid: z.boolean().optional() }).strict();

export { MAX_IMPORT_BYTES, MAX_IMPORT_ROWS };

/** multipart/form-data with a "file" field (.xlsx). The size is checked before the body is read. */
export function handleImportPreview(request: Request, deps: OrdersDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireOrdersEditor(request, deps);
    if (Number(request.headers.get("content-length") ?? "0") > MAX_IMPORT_BYTES + 65_536) throw new ApiError(413, "IMPORT_TOO_LARGE");
    if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("multipart/form-data")) throw new ApiError(415, "UNSUPPORTED_MEDIA_TYPE");
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new ApiError(400, "IMPORT_INVALID_FILE");
    }
    const file = form.get("file");
    if (!(file instanceof File)) throw new ApiError(400, "VALIDATION_FAILED");
    if (file.size > MAX_IMPORT_BYTES) throw new ApiError(413, "IMPORT_TOO_LARGE", { maxBytes: MAX_IMPORT_BYTES });
    const result = await previewImport(deps, actor, { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    return jsonResponse(result, 201);
  });
}

export function handleImportCommit(request: Request, deps: OrdersDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const actor = await requireOrdersEditor(request, deps);
    const body = await readJson(request, commitSchema);
    return jsonResponse(await commitImport(deps, actor, body.jobId, { skipInvalid: body.skipInvalid === true }));
  });
}

export function handleImportTemplate(request: Request, deps: OrdersDeps): Promise<Response> {
  return handle(async () => {
    await requireOrdersEditor(request, deps);
return new Response(new Uint8Array(await buildOrdersTemplate()), {
      status: 200,
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": 'attachment; filename="orders-template.xlsx"',
        "cache-control": "no-store",
      },
    });
  });
}