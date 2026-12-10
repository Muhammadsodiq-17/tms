import { describe, expect, it } from "vitest";
import {
  addDays,
  isPeriodKind,
  lastMonths,
  lastWeeks,
  localDateOf,
  localMidnight,
  parseMonthParam,
  resolvePeriod,
  safeZone,
} from "./period";

const TASHKENT = "Asia/Tashkent";
const iso = (date: Date): string => date.toISOString();

describe("period boundaries in the company timezone", () => {
  it("starts a month at local midnight, not UTC midnight", () => {
    const period = resolvePeriod("month", { year: 2026, month: 12 }, TASHKENT);
    expect(period.key).toBe("2026-12");
    expect(iso(period.from)).toBe("2026-11-30T19:00:00.000Z");
    expect(iso(period.to)).toBe("2026-12-31T19:00:00.000Z");
  });

  it("builds quarters and years from local calendar boundaries", () => {
    const quarter = resolvePeriod("quarter", { year: 2026, month: 12 }, TASHKENT);
    expect(quarter.key).toBe("2026-Q4");
    expect(iso(quarter.from)).toBe("2026-09-30T19:00:00.000Z");
    expect(iso(quarter.to)).toBe("2026-12-31T19:00:00.000Z");
    const year = resolvePeriod("year", { year: 2026, month: 5 }, TASHKENT);
    expect(year.key).toBe("2026");
    expect(iso(year.from)).toBe("2025-12-31T19:00:00.000Z");
    expect(iso(year.to)).toBe("2026-12-31T19:00:00.000Z");
  });

  it("follows daylight saving time", () => {
    const march = resolvePeriod("month", { year: 2026, month: 3 }, "America/New_York");
    expect(iso(march.from)).toBe("2026-03-01T05:00:00.000Z");
    expect(iso(march.to)).toBe("2026-04-01T04:00:00.000Z");
  });

  it("falls back to UTC for an unknown zone", () => {
    expect(safeZone("Not/AZone")).toBe("UTC");
    expect(safeZone(TASHKENT)).toBe(TASHKENT);
    expect(iso(resolvePeriod("month", { year: 2026, month: 12 }, safeZone("Not/AZone")).from)).toBe("2026-12-01T00:00:00.000Z");
  });

  it("reads today's calendar date in the zone", () => {
    expect(localDateOf(new Date("2026-12-07T20:00:00.000Z"), TASHKENT)).toEqual({ year: 2026, month: 12, day: 8 });
    expect(localDateOf(new Date("2026-12-07T05:00:00.000Z"), "America/New_York")).toEqual({ year: 2026, month: 12, day: 7 });
    expect(iso(localMidnight(addDays({ year: 2026, month: 12, day: 31 }, 1), TASHKENT))).toBe("2026-12-31T19:00:00.000Z");
  });
});

describe("trend slots", () => {
  it("lists six months ending with the anchor, across a year change", () => {
    expect(lastMonths({ year: 2026, month: 2 }, 6, TASHKENT).map((slot) => slot.key)).toEqual([
      "2025-09",
      "2025-10",
      "2025-11",
      "2025-12",
      "2026-01",
      "2026-02",
    ]);
  });

  it("lists eight Monday-to-Sunday weeks ending with the current week", () => {
    const weeks = lastWeeks({ year: 2026, month: 12, day: 9 }, 8, TASHKENT);
    expect(weeks.map((week) => week.start)).toEqual([
      "2026-10-19",
      "2026-10-26",
      "2026-11-02",
      "2026-11-09",
      "2026-11-16",
      "2026-11-23",
      "2026-11-30",
      "2026-12-07",
    ]);
    expect(iso(weeks[7].from)).toBe("2026-12-06T19:00:00.000Z");
    expect(iso(weeks[7].to)).toBe("2026-12-13T19:00:00.000Z");
    expect(weeks[6].to.getTime()).toBe(weeks[7].from.getTime());
  });
});

describe("query parsing", () => {
  it("accepts YYYY-MM only", () => {
    expect(parseMonthParam("2026-12")).toEqual({ year: 2026, month: 12 });
    for (const bad of ["2026-13", "2026-00", "2026-1", "26-12", "1999-12", "2101-01", "2026-12-01", ""]) {
      expect(parseMonthParam(bad), bad).toBeNull();
    }
    expect(isPeriodKind("quarter")).toBe(true);
    expect(isPeriodKind("week")).toBe(false);
  });
});