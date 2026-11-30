import { parseInstant } from "@/server/assignment/handlers";
import { requirePermission } from "@/server/auth/guards";
import { ApiError, handle, jsonResponse } from "@/server/http";
import { resolveActor } from "@/server/orders/handlers";
import type { OrdersDeps } from "@/server/orders/ports";
import { getSchedule } from "./service";

/** ?from= is an instant (a plain date means midnight UTC), ?days= is 1 to 31 (default 7). */
export function handleSchedule(request: Request, deps: OrdersDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("SCHEDULE", "VIEW")(request, deps);
    const params = new URL(request.url).searchParams;
    const rawFrom = params.get("from");
    const now = deps.now();
    const from = rawFrom === null || rawFrom === "" ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) : parseInstant(rawFrom);
    const rawDays = params.get("days");
    const days = rawDays === null || rawDays === "" ? 7 : Number(rawDays);
    if (from === null || !Number.isInteger(days) || days < 1 || days > 31) throw new ApiError(400, "VALIDATION_FAILED");
    return jsonResponse(await getSchedule(deps, await resolveActor(deps, ctx), { from, days }));
  });
}