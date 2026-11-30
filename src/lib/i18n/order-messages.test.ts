import { describe, expect, it } from "vitest";
import { LOCALES } from "./locales";
import { orderMessages } from "./order-messages";

const placeholders = (text: string): string => (text.match(/\{\w+\}/g) ?? []).sort().join(",");

describe("order messages", () => {
  const keys = Object.keys(orderMessages.uz).sort();

  it("has the same keys, no empty text and the same placeholders in every locale", () => {
    for (const locale of LOCALES) expect(Object.keys(orderMessages[locale]).sort()).toEqual(keys);
    for (const key of keys) {
      const reference = (orderMessages.uz as Readonly<Record<string, string>>)[key] ?? "";
      for (const locale of LOCALES) {
        const value = (orderMessages[locale] as Readonly<Record<string, string>>)[key] ?? "";
        expect(value, `${locale}:${key}`).not.toBe("");
        expect(placeholders(value), `${locale}:${key}`).toBe(placeholders(reference));
      }
    }
  });

  it("covers every error code and row error the order and import routes can produce", () => {
    for (const code of [
      "INVALID_TRANSITION", "ORDER_LOCKED", "FIELD_LOCKED", "ORDER_NOT_ASSIGNABLE", "SCHEDULE_CONFLICT", "ASSIGN_REQUIRED",
      "STATUS_MANAGED_BY_FINANCE", "DRIVER_STATUS_FORBIDDEN", "STATUS_CONFLICT", "CLIENT_NOT_FOUND", "CLIENT_INACTIVE",
      "CATEGORY_INACTIVE", "VEHICLE_NOT_FOUND", "DRIVER_NOT_FOUND", "VEHICLE_INACTIVE", "DRIVER_INACTIVE",
      "IMPORT_TOO_LARGE", "IMPORT_TOO_MANY_ROWS", "IMPORT_INVALID_FILE", "IMPORT_HAS_ERRORS", "IMPORT_EXPIRED",
      "IMPORT_NOT_PENDING", "IMPORT_STALE", "IMPORT_EMPTY", "IMPORT_MISSING_COLUMNS",
    ]) {
      expect(keys, code).toContain(`apiError.${code}`);
    }
    for (const code of ["REQUIRED", "INVALID_VALUE", "INVALID_DATE", "INVALID_PRICE", "NOT_FOUND", "AMBIGUOUS", "BEFORE_PICKUP", "NOT_ALLOWED_FOR_LOCAL", "LOCAL_MUST_BE_UZ", "SAME_COUNTRY"]) {
      expect(keys, code).toContain(`rowError.${code}`);
    }
    for (const status of ["LOADING", "IN_TRANSIT", "DELIVERED", "CANCELLED"]) expect(keys).toContain(`statusAction.${status}`);
  });
});