import { divRoundHalfAwayFromZero, minorFromJson } from "@/lib/money";

export interface ScaledBars {
  /** Vertical position of the zero line, measured from the top of the chart area. */
  zeroY: number;
  bars: Array<{ y: number; height: number }>;
}

/** Fits positive and negative values into `height`; all values share one scale. */
export function scaleSeries(values: readonly number[], height: number): ScaledBars {
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  const span = max - min;
  if (span === 0 || !Number.isFinite(span)) {
    return { zeroY: height, bars: values.map(() => ({ y: height, height: 0 })) };
  }
  const zeroY = (max / span) * height;
  return {
    zeroY,
    bars: values.map((value) => {
      const barHeight = (Math.abs(value) / span) * height;
      return { y: value >= 0 ? zeroY - barHeight : zeroY, height: barHeight };
    }),
  };
}

/** Bar width as a whole percent of the largest value; a positive value is never thinner than 2%. */
export function barPercent(value: number, max: number): number {
  if (!(max > 0) || !(value > 0)) return 0;
  return Math.min(100, Math.max(2, Math.round((value / max) * 100)));
}

/** Share in basis points (2500 = 25%), exact bigint maths, rounded half away from zero. */
export function shareBps(part: bigint, total: bigint): number {
  return total <= 0n ? 0 : Number(divRoundHalfAwayFromZero(part * 10_000n, total));
}

/** For drawing only: amounts are shown from the exact strings, never from this number. */
export function chartNumber(amountJson: string): number {
  return Number(minorFromJson(amountJson));
}