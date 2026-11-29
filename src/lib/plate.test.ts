import { describe, expect, it } from "vitest";
import { formatPlate, isValidPlate, normalizePlate } from "./plate";

describe("normalizePlate", () => {
  it.each([
    ["01 A 123 BC", "01A123BC"],
    ["01a123bc", "01A123BC"],
    ["01-123-abc", "01123ABC"],
    ["01 А 123 ВС", "01A123BC"],
    ["  x  ", "X"],
    ["!!", ""],
    ["", ""],
  ])("normalises %j", (input, expected) => {
    expect(normalizePlate(input)).toBe(expected);
  });

  it("gives the same result for every way of writing one plate", () => {
    const forms = ["01 A 123 BC", "01a123bc", "01-A-123-BC", "01 А 123 ВС"];
    expect(new Set(forms.map(normalizePlate)).size).toBe(1);
  });
});

describe("isValidPlate", () => {
  it("accepts 4 to 12 letters and digits", () => {
    expect(isValidPlate("01A123BC")).toBe(true);
    expect(isValidPlate("A1B2")).toBe(true);
    expect(isValidPlate("A1")).toBe(false);
    expect(isValidPlate("A".repeat(13))).toBe(false);
    expect(isValidPlate("")).toBe(false);
  });
});

describe("formatPlate", () => {
  it("formats the two Uzbek shapes and leaves others alone", () => {
    expect(formatPlate("01A123BC")).toBe("01 A 123 BC");
    expect(formatPlate("01123ABC")).toBe("01 123 ABC");
    expect(formatPlate("XYZ12345")).toBe("XYZ12345");
  });
});