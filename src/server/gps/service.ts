import type { PositionEvent } from "@/server/realtime/bus";
import type { GpsDeps, NewPoint } from "./ports";

/** At most one stored point per device in this interval, so the latest position may lag by up to this much. */
export const MIN_POINT_INTERVAL_MS = 10_000;

export interface SaveResult {
  saved: number;
  duplicates: number;
  throttled: number;
}

export async function savePoints(
  deps: Pick<GpsDeps, "repo" | "publish">,
  companyId: string,
  points: readonly NewPoint[],
): Promise<SaveResult> {
  const byDevice = new Map<string, NewPoint[]>();
  for (const point of points) {
    const list = byDevice.get(point.deviceId) ?? [];
    list.push(point);
    byDevice.set(point.deviceId, list);
  }

  const result: SaveResult = { saved: 0, duplicates: 0, throttled: 0 };
  const events: PositionEvent[] = [];

  for (const [deviceId, list] of byDevice) {
    const sorted = [...list].sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
    const first = sorted[0].recordedAt.getTime();
    const last = sorted[sorted.length - 1].recordedAt.getTime();
    const stored = (
      await deps.repo.recordedTimes(
        companyId,
        deviceId,
        new Date(first - MIN_POINT_INTERVAL_MS),
        new Date(last + MIN_POINT_INTERVAL_MS),
      )
    ).map((date) => date.getTime());
    const seen = new Set(stored);
    const keep: NewPoint[] = [];
    let cursor = 0;
    let lastKept = Number.NEGATIVE_INFINITY;

    for (const point of sorted) {
      const time = point.recordedAt.getTime();
      if (seen.has(time)) {
        result.duplicates += 1;
        continue;
      }
      while (cursor < stored.length && stored[cursor] <= time - MIN_POINT_INTERVAL_MS) cursor += 1;
      const nearStored = cursor < stored.length && stored[cursor] < time + MIN_POINT_INTERVAL_MS;
      if (nearStored || time - lastKept < MIN_POINT_INTERVAL_MS) {
        result.throttled += 1;
        continue;
      }
      keep.push(point);
      seen.add(time);
      lastKept = time;
    }

    // The unique index (companyId, deviceId, recordedAt) settles concurrent retries.
    const inserted = await deps.repo.insertPoints(companyId, keep);
    result.saved += inserted;
    result.duplicates += keep.length - inserted;

    const newest = keep[keep.length - 1];
    if (inserted > 0 && newest !== undefined && newest.vehicleId !== null) {
      events.push({
        vehicleId: newest.vehicleId,
        lat: newest.lat,
        lng: newest.lng,
        speed: newest.speed,
        heading: newest.heading,
        recordedAt: newest.recordedAt.toISOString(),
        source: newest.source,
      });
    }
  }

  deps.publish(companyId, events);
  return result;
}