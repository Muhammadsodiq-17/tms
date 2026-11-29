import { handleInviteUser, handleListUsers } from "@/server/company/handlers";
import { getDeps } from "@/server/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleListUsers(request, getDeps());
}

export function POST(request: Request): Promise<Response> {
  return handleInviteUser(request, getDeps());
}