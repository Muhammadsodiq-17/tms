import { getAddOns, setAddOn } from "@/server/admin/extras";
import { getExtrasDeps } from "@/server/admin/extras-repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, { params }: Context): Promise<Response> {
  return getAddOns(request, (await params).id, getExtrasDeps());
}

export async function PUT(request: Request, { params }: Context): Promise<Response> {
  return setAddOn(request, (await params).id, getExtrasDeps());
}