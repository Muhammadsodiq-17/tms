import { z } from "zod";
import { requirePermission } from "@/server/auth/guards";
import { ApiError, assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import { createMapProvider } from "@/server/maps/provider";
import { deviceIdSchema } from "./ingest-handler";
import type { GpsDeps } from "./ports";
import { requireWritable } from "@/server/plans/writable";

const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const deviceBody = z.object({ deviceId: deviceIdSchema.nullable() });

export function handleListDevices(request: Request, deps: GpsDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("SETTINGS", "VIEW")(request, deps);
    if (ctx.role === "DRIVER") throw new ApiError(403, "FORBIDDEN");
    const rows = await deps.repo.latestPositions(ctx.companyId);
    return jsonResponse({
      items: rows.map((row) => ({ vehicleId: row.vehicleId, plate: row.plate, deviceId: row.deviceId })),
    });
  });
}

export function handleSetDevice(request: Request, deps: GpsDeps, vehicleId: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("VEHICLES", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    if (ctx.role === "DRIVER") throw new ApiError(403, "FORBIDDEN");
    const id = idSchema.safeParse(vehicleId);
    if (!id.success) throw new ApiError(404, "NOT_FOUND");
    const { deviceId } = await readJson(request, deviceBody);
    const result = await deps.repo.setDevice(ctx.companyId, id.data, deviceId);
    if (result === "NOT_FOUND") throw new ApiError(404, "NOT_FOUND");
    if (result === "TAKEN") throw new ApiError(409, "DEVICE_TAKEN");
    await deps.audit.write({
      companyId: ctx.companyId,
      actorId: ctx.userId,
      actorRole: ctx.role,
      action: "GPS_DEVICE_SET",
      entityType: "Vehicle",
      entityId: id.data,
      ip: null,
      userAgent: request.headers.get("user-agent"),
    });
    return jsonResponse({ ok: true });
  });
}

export function handlePositions(request: Request, deps: GpsDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("VEHICLES", "VIEW")(request, deps);
    if (ctx.role === "DRIVER") throw new ApiError(403, "FORBIDDEN");
    if (!(await deps.hasGps(ctx.companyId))) throw new ApiError(403, "ADDON_REQUIRED", { upgrade: true });
    const rows = await deps.repo.latestPositions(ctx.companyId);
    const markers = createMapProvider().place(
      rows.flatMap((row) =>
        row.position === null
          ? []
          : [{ id: row.vehicleId, label: row.plate, lat: row.position.lat, lng: row.position.lng }],
      ),
    );
    return jsonResponse({
      markers,
      vehicles: rows.map((row) => ({
        vehicleId: row.vehicleId,
        plate: row.plate,
        recordedAt: row.position === null ? null : row.position.recordedAt.toISOString(),
        speed: row.position === null ? null : row.position.speed,
      })),
    });
  });
}