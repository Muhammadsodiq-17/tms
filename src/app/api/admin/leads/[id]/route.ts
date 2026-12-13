import { updateLead } from "@/server/admin/extras";
import { getExtrasDeps } from "@/server/admin/extras-repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  return updateLead(request, (await params).id, getExtrasDeps());
}