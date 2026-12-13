import { getPayrollDeps } from "@/server/payroll/deps";
import { handlePayPayroll } from "@/server/payroll/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  return handlePayPayroll(request, getPayrollDeps(), (await params).id);
}