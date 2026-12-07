import { getGpsDeps } from "@/server/gps/deps";
import { handleSetDevice } from "@/server/gps/view-handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PUT(request: Request, context: { params: Promise<{ vehicleId: string }> }): Promise<Response> {
  return handleSetDevice(request, getGpsDeps(), (await context.params).vehicleId);
}