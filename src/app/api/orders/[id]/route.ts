import { getOrdersDeps } from "@/server/orders/deps";
import { handleGetOrder, handleUpdateOrder } from "@/server/orders/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context): Promise<Response> {
  return handleGetOrder(request, getOrdersDeps(), (await context.params).id);
}

export async function PATCH(request: Request, context: Context): Promise<Response> {
  return handleUpdateOrder(request, getOrdersDeps(), (await context.params).id);
}