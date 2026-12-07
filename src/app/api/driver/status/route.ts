import { handleDriverStatus } from "@/server/driver/handlers";
import { getOrdersDeps } from "@/server/orders/deps";
import { handleChangeStatus } from "@/server/orders/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const deps = getOrdersDeps();
  return handleDriverStatus(request, deps, (original, orderId) => handleChangeStatus(original, deps, orderId));
}