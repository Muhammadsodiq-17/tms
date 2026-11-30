/** Uzbekistan has no daylight saving: Tashkent is UTC+5 all year. */
export const TASHKENT_OFFSET_MS = 5 * 3_600_000;
const DAY_MS = 86_400_000;

/** "2026-12-01 13:00" in Tashkent time. */
export const formatLocal = (date: Date): string => new Date(date.getTime() + TASHKENT_OFFSET_MS).toISOString().slice(0, 16).replace("T", " ");

/** The instant at which the given Tashkent calendar day ("YYYY-MM-DD") starts. */
export const localDayStart = (isoDay: string): Date => new Date(Date.parse(`${isoDay}T00:00:00.000Z`) - TASHKENT_OFFSET_MS);

export const addDays = (isoDay: string, days: number): string => new Date(Date.parse(`${isoDay}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** Zero-based day column of an instant inside a schedule that starts at `fromMs`, clamped to [0, days - 1]. */
export function dayColumn(valueMs: number, fromMs: number, days: number): number {
  return Math.min(Math.max(Math.floor((valueMs - fromMs) / DAY_MS), 0), days - 1);
}