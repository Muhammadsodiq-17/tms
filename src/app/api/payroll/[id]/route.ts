import { getPayrollDeps } from "@/server/payroll/deps";
import { handleDeletePayroll, handleGetPayroll, handleUpdatePayroll } from "@/server/payroll/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context): Promise<Response> {
  return handleGetPayroll(request, getPayrollDeps(), (await params).id);
}

export async function PATCH(request: Request, { params }: Context): Promise<Response> {
  return handleUpdatePayroll(request, getPayrollDeps(), (await params).id);
}

export async function DELETE(request: Request, { params }: Context): Promise<Response> {
  return handleDeletePayroll(request, getPayrollDeps(), (await params).id);
}
