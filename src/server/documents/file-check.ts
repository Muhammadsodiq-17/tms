/** Upload rules: pdf, jpg and png only, 10 MiB at most. The bytes decide the type, never the name or the declared MIME. */

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export type UploadExt = "pdf" | "jpg" | "png";
export type UploadMime = "application/pdf" | "image/jpeg" | "image/png";

export type UploadCheck =
  | { ok: true; ext: UploadExt; mime: UploadMime }
  | { ok: false; code: "EMPTY_FILE" | "FILE_TOO_LARGE" | "UNSUPPORTED_FILE_TYPE" };

const startsWith = (bytes: Uint8Array, signature: readonly number[]): boolean =>
  bytes.length >= signature.length && signature.every((value, index) => bytes[index] === value);

export function inspectUpload(bytes: Uint8Array): UploadCheck {
  if (bytes.length === 0) return { ok: false, code: "EMPTY_FILE" };
  if (bytes.length > MAX_UPLOAD_BYTES) return { ok: false, code: "FILE_TOO_LARGE" };
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return { ok: true, ext: "pdf", mime: "application/pdf" };
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { ok: true, ext: "jpg", mime: "image/jpeg" };
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { ok: true, ext: "png", mime: "image/png" };
  return { ok: false, code: "UNSUPPORTED_FILE_TYPE" };
}

/**
 * The name shown in lists: no path parts, no control characters, at most 100 characters of stem,
 * and the extension always comes from the sniffed type. It is only a label, never a path.
 */
export function safeDisplayName(declared: string, ext: UploadExt): string {
  const lastPart = declared.split(/[\\/]/).pop() ?? "";
  const withoutControls = [...lastPart].filter((char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127).join("");
  const stem = withoutControls.replace(/\.[A-Za-z0-9]{1,5}$/, "").replace(/^\.+/, "").trim().slice(0, 100).trim();
  return `${stem === "" ? "document" : stem}.${ext}`;
}

/** ASCII-only name for the Content-Disposition header. */
export function asciiDownloadName(displayName: string): string {
  const cleaned = displayName.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+/, "");
  return cleaned === "" || cleaned.startsWith(".") ? `document${cleaned.slice(cleaned.lastIndexOf("."))}` : cleaned;
}
