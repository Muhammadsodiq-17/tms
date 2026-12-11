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
export interface PointRow {
  key: string;
  name: string;
  lat: string;
  lng: string;
}

/** Accepts "41.311" or "41,311". Null when it is not a coordinate within ±limit. */
export function parseCoordinate(text: string, limit: number): number | null {
  const normalized = text.trim().replace(",", ".");
  if (!/^-?\d{1,3}(?:\.\d+)?$/.test(normalized)) return null;
  const value = Number(normalized);
  return Math.abs(value) <= limit ? value : null;
}

interface RequestPoint {
  id: string;
  lat: number;
  lng: number;
}

export type RouteRequest =
  | { ok: true; body: { start: RequestPoint; stops: RequestPoint[] } }
  | { ok: false; code: "INVALID_POINT" | "NO_STOPS" };

function toPoint(row: PointRow): RequestPoint | null {
  const lat = parseCoordinate(row.lat, 90);
  const lng = parseCoordinate(row.lng, 180);
  return lat === null || lng === null ? null : { id: row.key, lat, lng };
}

/** Completely empty stop rows are ignored. Ids are the row keys, so two stops may share a name. */
export function buildRouteRequest(start: PointRow, stops: readonly PointRow[]): RouteRequest {
  const origin = toPoint(start);
  if (origin === null) return { ok: false, code: "INVALID_POINT" };
  const points: RequestPoint[] = [];
  for (const row of stops) {
    if (`${row.name}${row.lat}${row.lng}`.trim() === "") continue;
    const point = toPoint(row);
    if (point === null) return { ok: false, code: "INVALID_POINT" };
    points.push(point);
  }
  if (points.length === 0) return { ok: false, code: "NO_STOPS" };
  return { ok: true, body: { start: origin, stops: points } };
}