import { handleCurrentOrder } from "@/server/driver/handlers";
import { getOrdersDeps } from "@/server/orders/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleCurrentOrder(request, getOrdersDeps());
}