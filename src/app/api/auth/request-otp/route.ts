import { handleRequestOtp } from "@/server/auth/handlers";
import { getDeps } from "@/server/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return handleRequestOtp(request, getDeps());
}