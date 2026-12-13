import { getPayrollDeps } from "@/server/payroll/deps";
import { handlePreviewPayroll } from "@/server/payroll/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return handlePreviewPayroll(request, getPayrollDeps());
}