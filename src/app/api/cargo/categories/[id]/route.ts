import { handleDeleteCategory, handleUpdateCategory } from "@/server/cargo/handlers";
import { getComplianceDeps } from "@/server/compliance/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: Context): Promise<Response> {
  return handleUpdateCategory(request, getComplianceDeps(), (await context.params).id);
}

export async function DELETE(request: Request, context: Context): Promise<Response> {
  return handleDeleteCategory(request, getComplianceDeps(), (await context.params).id);
}