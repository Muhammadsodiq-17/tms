export type PeriodKind = "month" | "quarter" | "year";
export const PERIOD_KINDS: readonly PeriodKind[] = ["month", "quarter", "year"];
export const isPeriodKind = (value: string): value is PeriodKind => (PERIOD_KINDS as readonly string[]).includes(value);

export interface LocalDate {
  year: number;
  month: number;
  day: number;
}
export interface Anchor {
  year: number;
  month: number;
}
/** Half-open [from, to), in instants. */
export interface Period {
  kind: PeriodKind;
  key: string;
  from: Date;
  to: Date;
}
export interface MonthSlot {
  key: string;
  from: Date;
  to: Date;
}
export interface WeekSlot {
  start: string;
  from: Date;
  to: Date;
}

export const FALLBACK_ZONE = "UTC";
const pad = (value: number): string => String(value).padStart(2, "0");
const formatters = new Map<string, Intl.DateTimeFormat>();

export function safeZone(zone: string): string {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return zone;
  } catch {
    return FALLBACK_ZONE;
  }
}

function formatterFor(zone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(zone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(zone, formatter);
  }
  return formatter;
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallClock(ms: number, zone: string): WallClock {
  const clock: WallClock = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0 };
  for (const part of formatterFor(zone).formatToParts(new Date(ms))) {
    if (
      part.type === "year" ||
      part.type === "month" ||
      part.type === "day" ||
      part.type === "hour" ||
      part.type === "minute" ||
      part.type === "second"
    ) {
      clock[part.type] = Number(part.value);
    }
  }
  return clock;
}

/** Offset of the zone from UTC at an instant, in milliseconds. */
function offsetMs(ms: number, zone: string): number {
  const clock = wallClock(ms, zone);
  const asUtc = Date.UTC(clock.year, clock.month - 1, clock.day, clock.hour % 24, clock.minute, clock.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

export function localDateOf(now: Date, zone: string): LocalDate {
  const clock = wallClock(now.getTime(), zone);
  return { year: clock.year, month: clock.month, day: clock.day };
}

export function addDays(date: LocalDate, days: number): LocalDate {
  const moved = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: moved.getUTCFullYear(), month: moved.getUTCMonth() + 1, day: moved.getUTCDate() };
}

export const formatLocalDate = (date: LocalDate): string => `${date.year}-${pad(date.month)}-${pad(date.day)}`;

/** The instant at which the given calendar day starts in the zone (two passes cover daylight saving changes). */
export function localMidnight(date: LocalDate, zone: string): Date {
  const wall = Date.UTC(date.year, date.month - 1, date.day);
  const first = wall - offsetMs(wall, zone);
  return new Date(wall - offsetMs(first, zone));
}

function normalizeMonth(year: number, month: number): Anchor {
  const moved = new Date(Date.UTC(year, month - 1, 1));
  return { year: moved.getUTCFullYear(), month: moved.getUTCMonth() + 1 };
}

const monthKey = (year: number, month: number): string => `${year}-${pad(month)}`;

function monthsRange(year: number, month: number, count: number, zone: string): { from: Date; to: Date } {
  const start = normalizeMonth(year, month);
  const end = normalizeMonth(year, month + count);
  return {
    from: localMidnight({ year: start.year, month: start.month, day: 1 }, zone),
    to: localMidnight({ year: end.year, month: end.month, day: 1 }, zone),
  };
}

export function resolvePeriod(kind: PeriodKind, anchor: Anchor, zone: string): Period {
  if (kind === "month") {
    return { kind, key: monthKey(anchor.year, anchor.month), ...monthsRange(anchor.year, anchor.month, 1, zone) };
  }
  if (kind === "quarter") {
    const startMonth = Math.floor((anchor.month - 1) / 3) * 3 + 1;
    return {
      kind,
      key: `${anchor.year}-Q${(startMonth - 1) / 3 + 1}`,
      ...monthsRange(anchor.year, startMonth, 3, zone),
    };
  }
  return { kind, key: String(anchor.year), ...monthsRange(anchor.year, 1, 12, zone) };
}

/** `count` calendar months ending with the anchor month, oldest first. */
export function lastMonths(anchor: Anchor, count: number, zone: string): MonthSlot[] {
  const slots: MonthSlot[] = [];
  for (let back = count - 1; back >= 0; back -= 1) {
    const month = normalizeMonth(anchor.year, anchor.month - back);
    slots.push({ key: monthKey(month.year, month.month), ...monthsRange(month.year, month.month, 1, zone) });
  }
  return slots;
}

/** `count` weeks (Monday to Sunday) ending with the week of `today`, oldest first. */
export function lastWeeks(today: LocalDate, count: number, zone: string): WeekSlot[] {
  const weekday = new Date(Date.UTC(today.year, today.month - 1, today.day)).getUTCDay();
  const monday = addDays(today, -((weekday + 6) % 7));
  const slots: WeekSlot[] = [];
  for (let back = count - 1; back >= 0; back -= 1) {
    const start = addDays(monday, -7 * back);
    slots.push({
      start: formatLocalDate(start),
      from: localMidnight(start, zone),
      to: localMidnight(addDays(start, 7), zone),
    });
  }
  return slots;
}

export function parseMonthParam(value: string): Anchor | null {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value);
  if (match === null) return null;
  const year = Number(match[1]);
  return year >= 2000 && year <= 2100 ? { year, month: Number(match[2]) } : null;
}