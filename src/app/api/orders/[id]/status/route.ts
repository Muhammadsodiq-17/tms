import { getOrdersDeps } from "@/server/orders/deps";
import { handleChangeStatus } from "@/server/orders/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: Context): Promise<Response> {
  return handleChangeStatus(request, getOrdersDeps(), (await context.params).id);
}