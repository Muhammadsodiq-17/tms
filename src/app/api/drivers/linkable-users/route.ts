import { getDomainDeps } from "@/server/domain/deps";
import { handleLinkableUsers } from "@/server/drivers/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleLinkableUsers(request, getDomainDeps());
}