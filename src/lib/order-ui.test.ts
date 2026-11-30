import { describe, expect, it } from "vitest";
import { addDays, dayColumn, formatLocal, localDayStart } from "./order-ui";

describe("order-ui", () => {
  it("shows instants in Tashkent time", () => {
    expect(formatLocal(new Date("2026-12-01T08:30:00.000Z"))).toBe("2026-12-01 13:30");
    expect(formatLocal(new Date("2026-12-01T20:00:00.000Z"))).toBe("2026-12-02 01:00");
  });

  it("starts a local day five hours before midnight UTC", () => {
    expect(localDayStart("2026-12-01").toISOString()).toBe("2026-11-30T19:00:00.000Z");
  });

  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("maps instants to clamped day columns", () => {
    const from = localDayStart("2026-12-01").getTime();
    const day = 86_400_000;
    expect(dayColumn(from, from, 7)).toBe(0);
    expect(dayColumn(from + day - 1, from, 7)).toBe(0);
    expect(dayColumn(from + day, from, 7)).toBe(1);
    expect(dayColumn(from - day, from, 7)).toBe(0);
    expect(dayColumn(from + 30 * day, from, 7)).toBe(6);
  });
});