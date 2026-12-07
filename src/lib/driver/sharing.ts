export const SEND_INTERVAL_MS = 30_000;

export type DriverTarget = "LOADING" | "IN_TRANSIT" | "DELIVERED";

export function nextTarget(status: string): DriverTarget | null {
  if (status === "ASSIGNED") return "LOADING";
  if (status === "LOADING") return "IN_TRANSIT";
  if (status === "IN_TRANSIT") return "DELIVERED";
  return null;
}

export const canShare = (status: string): boolean => nextTarget(status) !== null;
export const mustStopSharing = (httpStatus: number): boolean => [401, 403, 404, 409].includes(httpStatus);
export const isDue = (lastSentAt: number, now: number): boolean => now - lastSentAt >= SEND_INTERVAL_MS;

/** The browser reports metres per second; the server stores km/h. */
export function toKmh(speed: number | null): number | null {
  return speed === null || !Number.isFinite(speed) || speed < 0 ? null : Math.min(speed * 3.6, 300);
}