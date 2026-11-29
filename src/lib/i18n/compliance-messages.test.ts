import { describe, expect, it } from "vitest";
import { appMessages } from "./app-messages";
import { complianceMessages, pickErrorTexts } from "./compliance-messages";
import { LOCALES } from "./locales";

const placeholders = (text: string): string => (text.match(/\{\w+\}/g) ?? []).sort().join(",");

describe("compliance messages", () => {
  const keys = Object.keys(complianceMessages.uz).sort();

  it("has the same keys in every locale", () => {
    for (const locale of LOCALES) expect(Object.keys(complianceMessages[locale]).sort()).toEqual(keys);
  });

  it("has no empty text and the same placeholders everywhere", () => {
    for (const key of keys) {
      const reference = (complianceMessages.uz as Readonly<Record<string, string>>)[key] ?? "";
      for (const locale of LOCALES) {
        const value = (complianceMessages[locale] as Readonly<Record<string, string>>)[key] ?? "";
        expect(value, `${locale}:${key}`).not.toBe("");
        expect(placeholders(value), `${locale}:${key}`).toBe(placeholders(reference));
      }
    }
  });

  it("covers every document mode, required type and new API error code", () => {
    for (const mode of ["WARN_ONLY", "BLOCK_EXPIRED", "STRICT"]) {
      expect(keys).toContain(`docs.mode.${mode}`);
      expect(keys).toContain(`docs.mode.${mode}.text`);
    }
    for (const type of ["DRIVER_LICENSE", "VEHICLE_REGISTRATION", "INSURANCE"]) expect(keys).toContain(`docs.type.${type}`);
    for (const code of [
      "CARGO_VEHICLE_INCOMPATIBLE",
      "DOCUMENTS_BLOCKED",
      "CATEGORY_NOT_FOUND",
      "KIND_NOT_FOUND",
      "CATEGORY_UNRESTRICTED",
      "DUPLICATE_CELL",
      "CODE_IN_USE",
      "INVALID_WINDOW",
    ]) {
      expect(keys).toContain(`apiError.${code}`);
    }
  });

  it("merges error texts with the directory errors and keeps nothing else", () => {
    const merged = pickErrorTexts(appMessages.uz, complianceMessages.uz);
    expect(merged["apiError.PLATE_IN_USE"]).toBeDefined();
    expect(merged["apiError.DOCUMENTS_BLOCKED"]).toBeDefined();
    expect(Object.keys(merged).every((key) => key.startsWith("apiError."))).toBe(true);
  });
});