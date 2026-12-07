import { handleDriverPoint } from "@/server/driver/handlers";
import { getGpsDeps } from "@/server/gps/deps";
import { getOrdersDeps } from "@/server/orders/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return handleDriverPoint(request, getOrdersDeps(), getGpsDeps());
}