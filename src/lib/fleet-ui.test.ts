import { describe, expect, it } from "vitest";
import { buildRouteRequest, chartBars, formatCenti, formatKm, parseCoordinate } from "./fleet-ui";

describe("formatCenti", () => {
  it("uses a comma for uz and ru and a dot for en", () => {
    expect(formatCenti(3050, "uz")).toBe("30,50");
    expect(formatCenti(3050, "ru")).toBe("30,50");
    expect(formatCenti(3050, "en")).toBe("30.50");
  });

  it("pads the hundredths to two digits", () => {
    expect(formatCenti(0, "uz")).toBe("0,00");
    expect(formatCenti(5, "uz")).toBe("0,05");
    expect(formatCenti(9, "en")).toBe("0.09");
    expect(formatCenti(100, "uz")).toBe("1,00");
  });

  it("keeps trailing zeros and larger values", () => {
    expect(formatCenti(3000, "uz")).toBe("30,00");
    expect(formatCenti(3010, "en")).toBe("30.10");
    expect(formatCenti(12_345, "ru")).toBe("123,45");
  });
});

describe("formatKm", () => {
  it("shows kilometres with one decimal and a locale separator", () => {
    expect(formatKm(0, "uz")).toBe("0,0");
    expect(formatKm(1000, "uz")).toBe("1,0");
    expect(formatKm(12_345, "ru")).toBe("12,3");
    expect(formatKm(12_345, "en")).toBe("12.3");
  });

  it("rounds to the nearest tenth of a kilometre", () => {
    expect(formatKm(49, "uz")).toBe("0,0");
    expect(formatKm(50, "uz")).toBe("0,1");
    expect(formatKm(949, "uz")).toBe("0,9");
  });

  it("carries a rounded-up tenth into the whole kilometres", () => {
    expect(formatKm(950, "uz")).toBe("1,0");
    expect(formatKm(99_950, "en")).toBe("100.0");
  });
});

describe("chartBars", () => {
  const interval = (entryId: string, centiPer100Km: number, anomaly = false) => ({
    entryId,
    centiPer100Km,
    anomaly,
  });

  it("scales each bar to the largest value and passes id, value and anomaly through", () => {
    expect(chartBars([interval("a", 5000), interval("b", 10_000, true), interval("c", 2500)])).toEqual([
      { id: "a", heightPercent: 50, value: 5000, anomaly: false },
      { id: "b", heightPercent: 100, value: 10_000, anomaly: true },
      { id: "c", heightPercent: 25, value: 2500, anomaly: false },
    ]);
  });

  it("shows only the latest 12 intervals, oldest first, and nothing for no data", () => {
    const fifteen = Array.from({ length: 15 }, (_, index) => interval(`e${index + 1}`, 1000));
    const bars = chartBars(fifteen);
    expect(bars.map((bar) => bar.id)).toEqual(Array.from({ length: 12 }, (_, index) => `e${index + 4}`));
    expect(bars.every((bar) => bar.heightPercent === 100)).toBe(true);
    expect(chartBars([])).toEqual([]);
  });

  it("never draws a bar below 2 percent, even for zero values", () => {
    const mixed = chartBars([interval("a", 1), interval("b", 1000), interval("c", 0)]);
    expect(mixed.map((bar) => bar.heightPercent)).toEqual([2, 100, 2]);
    const zeros = chartBars([interval("x", 0), interval("y", 0)]);
    expect(zeros.map((bar) => bar.heightPercent)).toEqual([2, 2]);
  });
});

describe("route planner input", () => {
  const row = (key: string, lat: string, lng: string) => ({ key, name: "", lat, lng });

  it("reads coordinates with a dot or a comma and checks the range", () => {
    expect(parseCoordinate(" 41,311 ", 90)).toBe(41.311);
    expect(parseCoordinate("-69.28", 180)).toBe(-69.28);
    expect(parseCoordinate("91", 90)).toBeNull();
    expect(parseCoordinate("", 90)).toBeNull();
    expect(parseCoordinate("1e2", 180)).toBeNull();
  });

  it("skips empty rows and keeps row keys as ids", () => {
    const result = buildRouteRequest(row("start", "0", "0"), [row("s1", "", ""), row("s2", "0", "1")]);
    expect(result).toEqual({
      ok: true,
      body: { start: { id: "start", lat: 0, lng: 0 }, stops: [{ id: "s2", lat: 0, lng: 1 }] },
    });
  });

  it("reports a half-filled row and a route without stops", () => {
    expect(buildRouteRequest(row("start", "0", "0"), [row("s1", "1", "")])).toEqual({
      ok: false,
      code: "INVALID_POINT",
    });
    expect(buildRouteRequest(row("start", "0", "0"), [row("s1", "", "")])).toEqual({
      ok: false,
      code: "NO_STOPS",
    });
  });
});