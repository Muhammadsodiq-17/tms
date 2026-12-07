import { getPodDeps } from "@/server/driver/deps";
import { handlePodUpload } from "@/server/driver/pod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return handlePodUpload(request, getPodDeps());
}