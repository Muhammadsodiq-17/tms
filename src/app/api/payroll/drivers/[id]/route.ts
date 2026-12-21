import { getPayrollDeps } from "@/server/payroll/deps";
import { handleUpdateDriverPay } from "@/server/payroll/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  return handleUpdateDriverPay(request, getPayrollDeps(), (await context.params).id);
}