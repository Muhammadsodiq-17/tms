import { describe, expect, it } from "vitest";
import { documentErrorText, documentMessages } from "./document-messages";

const LOCALES = ["uz", "ru", "en"] as const;

describe("document messages", () => {
  it("has the same keys in uz, ru and en, and no empty text", () => {
    const keys = Object.keys(documentMessages.uz).sort();
    for (const locale of LOCALES) {
      expect(Object.keys(documentMessages[locale]).sort(), locale).toEqual(keys);
      for (const [key, value] of Object.entries(documentMessages[locale])) expect(value.trim(), `${locale} ${key}`).not.toBe("");
    }
  });

  it("keeps the {date} placeholder in every language", () => {
    for (const locale of LOCALES) expect(documentMessages[locale]["documents.expiresOn"]).toContain("{date}");
  });

  it("labels every document type and every verify status", () => {
    const types = ["CMR", "TTN", "POD", "CONTRACT", "INVOICE", "CUSTOMS", "VEHICLE_REGISTRATION", "DRIVER_LICENSE", "INSURANCE", "OTHER"];
    for (const locale of LOCALES) {
      for (const type of types) expect(documentMessages[locale][`documents.type.${type}` as keyof (typeof documentMessages)["uz"]], `${locale} ${type}`).toBeTruthy();
      for (const status of ["VALID", "EXPIRED", "VOIDED"]) expect(documentMessages[locale][`verify.status.${status}` as keyof (typeof documentMessages)["uz"]]).toBeTruthy();
    }
  });

  it("turns API error codes into text and falls back to a generic message", () => {
    for (const locale of LOCALES) {
      const m = documentMessages[locale];
      expect(documentErrorText(m, "FILE_TOO_LARGE")).toBe(m["documents.error.FILE_TOO_LARGE"]);
      expect(documentErrorText(m, "SOMETHING_NEW")).toBe(m["documents.error.generic"]);
      expect(documentErrorText(m, null)).toBe(m["documents.error.generic"]);
    }
  });
});
