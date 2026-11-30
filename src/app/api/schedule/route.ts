import { getOrdersDeps } from "@/server/orders/deps";
import { handleSchedule } from "@/server/schedule/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleSchedule(request, getOrdersDeps());
}