import { isValidPlate, normalizePlate } from "../../src/lib/plate";

const PLATE_CANDIDATES = ["01 A 123 BC", "01 B 456 CD", "01 123 ABC", "01 456 BCD", "10 A 777 AA", "01A123BC"];

/** `count` distinct plates that pass src/lib/plate.ts, already normalized (the form the database stores). */
export function pickPlates(count: number): string[] {
  const valid = [
    ...new Set(PLATE_CANDIDATES.map((plate) => normalizePlate(plate)).filter((plate) => isValidPlate(plate))),
  ];
  if (valid.length < count) {
    throw new Error(
      `fewer than ${count} sample plates are valid for src/lib/plate.ts: add valid plates to PLATE_CANDIDATES in e2e/helpers/plates.ts`,
    );
  }
  return valid.slice(0, count);
}