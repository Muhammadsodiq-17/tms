import { describe, expect, it } from "vitest";
import { COUNTRY_CODES, countryOptions } from "./countries";
import { checkOrderForm, issuesFromApi } from "./order-validation";

const dates = (pickup: string, delivery: string) => checkOrderForm({ pickup, delivery }, ["pickup", "delivery"]);

describe("checkOrderForm", () => {
  it("requires both times", () => {
    expect(dates("", "")).toEqual([
      { field: "pickup", code: "REQUIRED" },
      { field: "delivery", code: "REQUIRED" },
    ]);
  });
  it("rejects years outside 2000-2100", () => {
    expect(dates("0202-01-01T10:00", "2101-01-01T10:00").map((issue) => issue.code)).toEqual([
      "DATE_OUT_OF_RANGE",
      "DATE_OUT_OF_RANGE",
    ]);
  });
  it("rejects delivery before pickup and accepts a good pair", () => {
    expect(dates("2026-05-02T10:00", "2026-05-01T10:00")).toEqual([{ field: "delivery", code: "BEFORE_PICKUP" }]);
    expect(dates("2026-05-01T10:00", "2026-05-02T10:00")).toEqual([]);
  });
});

describe("issuesFromApi", () => {
  it("maps API names to form fields", () => {
    const body = { error: { code: "VALIDATION_FAILED", issues: [{ path: "cmrNumber", message: "REQUIRED" }] } };
    expect(issuesFromApi(body)).toEqual([{ field: "cmr", code: "REQUIRED" }]);
    expect(issuesFromApi(null)).toEqual([]);
  });
});

describe("countries", () => {
  it("has unique two-letter codes and named options", () => {
    expect(new Set(COUNTRY_CODES).size).toBe(COUNTRY_CODES.length);
    expect(COUNTRY_CODES.every((code) => /^[A-Z]{2}$/.test(code))).toBe(true);
    expect(countryOptions("en").find((option) => option.id === "DE")?.label).toBe("Germany (DE)");
  });
});
