import { ApiError } from "@/server/http";
import { requireUser, type GuardDeps } from "./guards";

export async function requireSuperadmin(
  request: Request,
  deps: Pick<GuardDeps, "sessions" | "users">,
): Promise<{ userId: string }> {
  const user = await requireUser(request, deps);
  if (user.role !== "SUPERADMIN" || user.companyId !== null) throw new ApiError(403, "FORBIDDEN");
  return { userId: user.id };
}