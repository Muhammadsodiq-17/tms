import type { AppLocale } from "./i18n/locales";

const CHART_LIMIT = 12;

const separator = (locale: AppLocale): string => (locale === "en" ? "." : ",");

/** 3050 -> "30,50" (uz, ru) or "30.50" (en). For litres and L/100 km held in hundredths. */
export function formatCenti(centi: number, locale: AppLocale): string {
  return `${Math.floor(centi / 100)}${separator(locale)}${String(centi % 100).padStart(2, "0")}`;
}

/** Whole metres -> kilometres with one decimal. */
export function formatKm(meters: number, locale: AppLocale): string {
  const tenths = Math.round(meters / 100);
  return `${Math.floor(tenths / 10)}${separator(locale)}${tenths % 10}`;
}

export interface ChartBar {
  id: string;
  /** 2..100, relative to the largest shown value. */
  heightPercent: number;
  value: number;
  anomaly: boolean;
}

/** The latest intervals, oldest first, scaled for a bar chart. */
export function chartBars(
  intervals: ReadonlyArray<{ entryId: string; centiPer100Km: number; anomaly: boolean }>,
): ChartBar[] {
  const shown = intervals.slice(-CHART_LIMIT);
  const max = Math.max(1, ...shown.map((item) => item.centiPer100Km));
  return shown.map((item) => ({
    id: item.entryId,
    heightPercent: Math.max(2, Math.round((item.centiPer100Km / max) * 100)),
    value: item.centiPer100Km,
    anomaly: item.anomaly,
  }));
}