import { getPayrollDeps } from "@/server/payroll/deps";
import { handleCreatePayroll, handleListPayroll } from "@/server/payroll/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return handleListPayroll(request, getPayrollDeps());
}

export function POST(request: Request): Promise<Response> {
  return handleCreatePayroll(request, getPayrollDeps());
}