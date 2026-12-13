/** Payroll days are calendar days in Asia/Tashkent (UTC+5, no daylight saving). */
const OFFSET_MS = 5 * 60 * 60 * 1000;

export const periodStartOf = (day: string): Date => new Date(`${day}T00:00:00.000+05:00`);
export const periodEndOf = (day: string): Date => new Date(`${day}T23:59:59.999+05:00`);
export const payrollDayOf = (date: Date): string => new Date(date.getTime() + OFFSET_MS).toISOString().slice(0, 10);