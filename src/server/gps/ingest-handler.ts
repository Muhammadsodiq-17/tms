import { z } from "zod";
import { hashToken } from "@/server/auth/session";
import { ApiError, handle, jsonResponse } from "@/server/http";
import { API_KEY_PATTERN } from "./integration";
import type { GpsDeps, NewPoint } from "./ports";
import { savePoints } from "./service";

export const MAX_BATCH = 500;
export const MAX_BODY_BYTES = 256 * 1024;
const MAX_FUTURE_MS = 5 * 60 * 1000;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** "phone:" is reserved for driver phones. */
export const deviceIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine((value) => !value.toLowerCase().startsWith("phone:"));

const pointSchema = z.object({
  deviceId: deviceIdSchema,
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  speed: z.number().min(0).max(300).optional(),
  heading: z.number().min(0).lt(360).optional(),
  time: z.iso.datetime({ offset: true }),
});

const batchSchema = z.object({ points: z.array(z.unknown()).min(1) });

type Rejection = { index: number; code: "INVALID_POINT" | "UNKNOWN_DEVICE" | "TIME_IN_FUTURE" | "TIME_TOO_OLD" };

/** Stops reading as soon as the cap is passed, whatever Content-Length claims. */
async function readCappedJson(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (reader === undefined) throw new ApiError(400, "INVALID_BODY");
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new ApiError(413, "BODY_TOO_LARGE");
    }
    text += decoder.decode(value, { stream: true });
  }
  try {
    return JSON.parse(text + decoder.decode());
  } catch {
    throw new ApiError(400, "INVALID_BODY");
  }
}

export function handleIngest(request: Request, deps: GpsDeps): Promise<Response> {
  return handle(async () => {
    const raw = request.headers.get("x-api-key");
    if (raw === null || !API_KEY_PATTERN.test(raw)) throw new ApiError(401, "INVALID_API_KEY");
    const key = await deps.repo.findActiveKeyByHash(hashToken(raw));
    if (key === null) throw new ApiError(401, "INVALID_API_KEY");
    if (!(await deps.limiter.hit(key.id))) throw new ApiError(429, "RATE_LIMITED");
    if (!(await deps.hasGps(key.companyId))) throw new ApiError(403, "ADDON_REQUIRED", { upgrade: true });

    const batch = batchSchema.safeParse(await readCappedJson(request));
    if (!batch.success) throw new ApiError(400, "INVALID_BODY");
    if (batch.data.points.length > MAX_BATCH) throw new ApiError(413, "BATCH_TOO_LARGE", { max: MAX_BATCH });

    const now = deps.now().getTime();
    const rejected: Rejection[] = [];
    const valid: Array<{ index: number; point: z.infer<typeof pointSchema> }> = [];
    batch.data.points.forEach((candidate, index) => {
      const parsed = pointSchema.safeParse(candidate);
      if (!parsed.success) {
        rejected.push({ index, code: "INVALID_POINT" });
        return;
      }
      const time = Date.parse(parsed.data.time);
      if (time > now + MAX_FUTURE_MS) rejected.push({ index, code: "TIME_IN_FUTURE" });
      else if (time < now - MAX_AGE_MS) rejected.push({ index, code: "TIME_TOO_OLD" });
      else valid.push({ index, point: parsed.data });
    });

    const devices = await deps.repo.vehiclesByDevice(key.companyId, [...new Set(valid.map((item) => item.point.deviceId))]);
    const vehicleOf = new Map(devices.map((device) => [device.deviceId, device.vehicleId]));
    const points: NewPoint[] = [];
    for (const { index, point } of valid) {
      const vehicleId = vehicleOf.get(point.deviceId);
      if (vehicleId === undefined) {
        rejected.push({ index, code: "UNKNOWN_DEVICE" });
        continue;
      }
      points.push({
        integrationId: key.id,
        vehicleId,
        driverId: null,
        deviceId: point.deviceId,
        lat: point.lat,
        lng: point.lng,
        speed: point.speed ?? null,
        heading: point.heading ?? null,
        recordedAt: new Date(point.time),
        source: "TRACKER",
      });
    }

    await deps.repo.touchKey(key.companyId, key.id, deps.now());
    rejected.sort((a, b) => a.index - b.index);
    if (points.length === 0) return jsonResponse({ saved: 0, duplicates: 0, throttled: 0, rejected }, 422);
    return jsonResponse({ ...(await savePoints(deps, key.companyId, points)), rejected });
  });
}