import { getOrdersDeps } from "@/server/orders/deps";
import { handleAssignOrder, handleSuggestAssignment } from "@/server/orders/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** GET suggests a free, compatible vehicle and driver; POST confirms an assignment. */
export async function GET(request: Request, context: Context): Promise<Response> {
  return handleSuggestAssignment(request, getOrdersDeps(), (await context.params).id);
}

export async function POST(request: Request, context: Context): Promise<Response> {
  return handleAssignOrder(request, getOrdersDeps(), (await context.params).id);
}