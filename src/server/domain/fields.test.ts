import { describe, expect, it } from "vitest";
import { isoDay, isIsoDate, normalizeContactPhone, optionalDate, optionalEmail, optionalPhone, optionalText, requiredPhone } from "./fields";
import { assertDeleted, parseId, parseListQuery, parseOptionalId } from "./http";

describe("normalizeContactPhone", () => {
  it.each([
    ["90 123 45 67", "+998901234567"],
    ["+998 (90) 123-45-67", "+998901234567"],
    ["+7 912 345 67 89", "+79123456789"],
    ["+44 20 7946 0958", "+442079460958"],
  ])("accepts %j", (input, expected) => {
    expect(normalizeContactPhone(input)).toBe(expected);
  });

  it.each(["", "abc", "12345", "+0123456789", "8 90 123 45 67"])("rejects %j", (input) => {
    expect(normalizeContactPhone(input)).toBeNull();
  });
});

describe("field schemas", () => {
  it("turns empty text into null and trims", () => {
    expect(optionalText(10).parse("  ")).toBeNull();
    expect(optionalText(10).parse(" hi ")).toBe("hi");
    expect(optionalText(10).parse(null)).toBeNull();
    expect(() => optionalText(3).parse("toolong")).toThrow();
  });

  it("validates phones and emails", () => {
    expect(requiredPhone.parse("90 123 45 67")).toBe("+998901234567");
    expect(() => requiredPhone.parse("")).toThrow();
    expect(optionalPhone.parse("")).toBeNull();
    expect(() => optionalPhone.parse("nope")).toThrow();
    expect(optionalEmail.parse(" Ali@Example.TEST ")).toBe("ali@example.test");
    expect(optionalEmail.parse("")).toBeNull();
    expect(() => optionalEmail.parse("not-an-email")).toThrow();
  });

  it("parses calendar dates at midnight UTC and rejects impossible ones", () => {
    expect(optionalDate.parse("2026-12-31")).toEqual(new Date("2026-12-31T00:00:00.000Z"));
    expect(optionalDate.parse("")).toBeNull();
    expect(() => optionalDate.parse("2026-02-30")).toThrow();
    expect(() => optionalDate.parse("31.12.2026")).toThrow();
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isoDay(new Date("2026-12-31T00:00:00.000Z"))).toBe("2026-12-31");
    expect(isoDay(null)).toBeNull();
  });
});

describe("request helpers", () => {
  const request = (query: string): Request => new Request(`http://localhost:3000/api/x${query}`);

  it("parses the list query with safe defaults", () => {
    expect(parseListQuery(request(""))).toEqual({ q: null, status: "active", limit: 50, offset: 0 });
    expect(parseListQuery(request("?q=%20abc%20&status=all&limit=10&offset=20"))).toEqual({
      q: "abc",
      status: "all",
      limit: 10,
      offset: 20,
    });
  });

  it.each(["?status=deleted", "?limit=0", "?limit=101", "?offset=-1", "?limit=abc"])("rejects %s", (query) => {
    expect(() => parseListQuery(request(query))).toThrow();
  });

  it("treats malformed ids as not found and malformed filters as invalid", () => {
    expect(parseId("abc_123-x")).toBe("abc_123-x");
    expect(() => parseId("../etc")).toThrow(expect.objectContaining({ status: 404 }));
    expect(parseOptionalId(request("?kindId=k_1"), "kindId")).toBe("k_1");
    expect(parseOptionalId(request(""), "kindId")).toBeNull();
    expect(() => parseOptionalId(request("?kindId=a%20b"), "kindId")).toThrow(expect.objectContaining({ status: 400 }));
  });

  it("maps delete results", () => {
    expect(() => assertDeleted("deleted")).not.toThrow();
    expect(() => assertDeleted("not_found")).toThrow(expect.objectContaining({ status: 404 }));
    expect(() => assertDeleted("in_use")).toThrow(expect.objectContaining({ status: 409, code: "IN_USE" }));
  });
});