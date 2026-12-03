import { describe, expect, it } from "vitest";
import { MAX_UPLOAD_BYTES, asciiDownloadName, inspectUpload, safeDisplayName } from "./file-check";

const bytes = (...values: number[]): Uint8Array => new Uint8Array(values);
const text = (value: string): Uint8Array => new TextEncoder().encode(value);

describe("inspectUpload", () => {
  it("recognises pdf, jpg and png by their first bytes", () => {
    expect(inspectUpload(text("%PDF-1.7 body"))).toEqual({ ok: true, ext: "pdf", mime: "application/pdf" });
    expect(inspectUpload(bytes(0xff, 0xd8, 0xff, 0xe1, 0))).toEqual({ ok: true, ext: "jpg", mime: "image/jpeg" });
    expect(inspectUpload(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toEqual({ ok: true, ext: "png", mime: "image/png" });
  });

  it("rejects everything else, however it is named", () => {
    for (const sample of [text("MZ\u0090 program"), text("<html><script>alert(1)</script>"), text("PK\u0003\u0004 zip"), text("GIF89a"), text("hello"), text("%PD")]) {
      expect(inspectUpload(sample)).toEqual({ ok: false, code: "UNSUPPORTED_FILE_TYPE" });
    }
  });

  it("does not accept a signature that is not at the very start", () => {
    expect(inspectUpload(text(" %PDF-1.4"))).toEqual({ ok: false, code: "UNSUPPORTED_FILE_TYPE" });
  });

  it("refuses empty files and anything over 10 MiB, and accepts exactly 10 MiB", () => {
    expect(inspectUpload(new Uint8Array(0))).toEqual({ ok: false, code: "EMPTY_FILE" });
    const limit = new Uint8Array(MAX_UPLOAD_BYTES);
    limit.set(text("%PDF-"));
    expect(inspectUpload(limit).ok).toBe(true);
    const over = new Uint8Array(MAX_UPLOAD_BYTES + 1);
    over.set(text("%PDF-"));
    expect(inspectUpload(over)).toEqual({ ok: false, code: "FILE_TOO_LARGE" });
  });
});

describe("safeDisplayName", () => {
  it("drops path parts, control characters and the declared extension", () => {
    expect(safeDisplayName("../../etc/passwd.exe", "pdf")).toBe("passwd.pdf");
    expect(safeDisplayName("C:\\Users\\a\\skan\u0000.PDF", "pdf")).toBe("skan.pdf");
    expect(safeDisplayName("photo.txt", "jpg")).toBe("photo.jpg");
  });

  it("falls back to a neutral name and caps the length", () => {
    expect(safeDisplayName("   ", "png")).toBe("document.png");
    expect(safeDisplayName(".hidden", "png")).toBe("hidden.png");
    expect(safeDisplayName("a".repeat(300), "pdf")).toHaveLength(104);
  });
});

describe("asciiDownloadName", () => {
  it("keeps only safe ASCII for the header", () => {
    expect(asciiDownloadName("Hujjat ñ.jpg")).toBe("Hujjat_.jpg");
    expect(asciiDownloadName('x"; y=z.pdf')).toBe("x_y_z.pdf");
    expect(asciiDownloadName("ñ.pdf")).toBe("document.pdf");
  });
});
