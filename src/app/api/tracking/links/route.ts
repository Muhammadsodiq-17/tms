import { getTrackingDeps, handleCreateLink, handleRevokeLinks } from "@/server/tracking/public-link";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return handleCreateLink(request, getTrackingDeps());
}

export async function DELETE(request: Request): Promise<Response> {
  return handleRevokeLinks(request, getTrackingDeps());
}