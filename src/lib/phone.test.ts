import { describe, expect, it } from "vitest";
import { formatPhone, normalizePhone } from "./phone";

describe("normalizePhone", () => {
  it.each([
    ["+998901234567", "+998901234567"],
    ["+998 90 123 45 67", "+998901234567"],
    ["+998 (90) 123-45-67", "+998901234567"],
    ["998901234567", "+998901234567"],
    ["90 123 45 67", "+998901234567"],
    ["  901234567 ", "+998901234567"],
    ["+998000000001", "+998000000001"],
  ])("normalises %j", (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it.each([
    "",
    "   ",
    "abc",
    "+7 912 345 67 89",
    "+99890123456",
    "+9989012345678",
    "8 90 123 45 67",
    "+998 90 123 45 6a",
    "99+8901234567",
    "+",
    "+901234567",
  ])("rejects %j", (input) => {
    expect(normalizePhone(input)).toBeNull();
  });
});

describe("formatPhone", () => {
  it("groups a valid number", () => {
    expect(formatPhone("+998901234567")).toBe("+998 90 123 45 67");
  });

  it("returns invalid input unchanged", () => {
    expect(formatPhone("123")).toBe("123");
  });
});