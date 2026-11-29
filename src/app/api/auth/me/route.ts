import { handleMe } from "@/server/auth/handlers";
import { getDeps } from "@/server/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleMe(request, getDeps());
}