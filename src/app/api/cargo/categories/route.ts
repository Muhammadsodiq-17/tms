import { handleCreateCategory, handleListCategories } from "@/server/cargo/handlers";
import { getComplianceDeps } from "@/server/compliance/deps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleListCategories(request, getComplianceDeps());
}

export function POST(request: Request): Promise<Response> {
  return handleCreateCategory(request, getComplianceDeps());
}