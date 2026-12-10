import { describe, expect, it } from "vitest";
import { barPercent, chartNumber, scaleSeries, shareBps } from "./chart-math";

describe("scaleSeries", () => {
  it("scales positive values from the baseline", () => {
    const { zeroY, bars } = scaleSeries([0, 50, 100], 100);
    expect(zeroY).toBe(100);
    expect(bars.map((bar) => bar.height)).toEqual([0, 50, 100]);
    expect(bars.map((bar) => bar.y)).toEqual([100, 50, 0]);
  });

  it("puts negative values below the zero line on the same scale", () => {
    const { zeroY, bars } = scaleSeries([100, -50], 90);
    expect(zeroY).toBeCloseTo(60);
    expect(bars[0]).toEqual({ y: 0, height: 60 });
    expect(bars[1].y).toBeCloseTo(60);
    expect(bars[1].height).toBeCloseTo(30);
  });

  it("draws nothing when everything is zero or not finite", () => {
    expect(scaleSeries([0, 0], 80)).toEqual({ zeroY: 80, bars: [{ y: 80, height: 0 }, { y: 80, height: 0 }] });
    expect(scaleSeries([], 80).bars).toEqual([]);
    expect(scaleSeries([Number.POSITIVE_INFINITY], 80).bars[0].height).toBe(0);
  });
});

describe("barPercent", () => {
  it("returns a whole percent of the maximum", () => {
    expect(barPercent(50, 200)).toBe(25);
    expect(barPercent(200, 200)).toBe(100);
  });

  it("keeps small positive values visible and ignores zero", () => {
    expect(barPercent(1, 100_000)).toBe(2);
    expect(barPercent(0, 10)).toBe(0);
    expect(barPercent(-5, 10)).toBe(0);
    expect(barPercent(5, 0)).toBe(0);
  });
});

describe("shareBps", () => {
  it("rounds half away from zero with exact maths", () => {
    expect(shareBps(1n, 3n)).toBe(3333);
    expect(shareBps(2n, 3n)).toBe(6667);
    expect(shareBps(1n, 2n)).toBe(5000);
    expect(shareBps(9_007_199_254_740_993n, 18_014_398_509_481_986n)).toBe(5000);
    expect(shareBps(5n, 0n)).toBe(0);
  });
});

describe("chartNumber", () => {
  it("reads decimal strings and rejects the rest", () => {
    expect(chartNumber("-12345")).toBe(-12345);
    expect(() => chartNumber("1.5")).toThrow();
  });
});