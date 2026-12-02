import { getOrdersDeps } from "@/server/orders/deps";
import { handleCreateOrder, handleListOrders } from "@/server/orders/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleListOrders(request, getOrdersDeps());
}

export async function POST(request: Request): Promise<Response> {
  return handleCreateOrder(request, getOrdersDeps());
}