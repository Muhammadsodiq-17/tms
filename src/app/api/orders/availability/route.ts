import { getOrdersDeps } from "@/server/orders/deps";
import { handleAvailability } from "@/server/orders/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleAvailability(request, getOrdersDeps());
}