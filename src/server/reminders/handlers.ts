import { requireCompany, type GuardDeps } from "@/server/auth/guards";
import { ApiError, handle, jsonResponse } from "@/server/http";
import { loadReminders, type RemindersRepo } from "./service";

export interface RemindersDeps extends GuardDeps {
  readonly now: () => Date;
  readonly repo: RemindersRepo;
}

/** Each part is included only when the user's role may view that area in the permission matrix. */
export function handleReminders(request: Request, deps: RemindersDeps): Promise<Response> {
  return handle(async () => {
    const { user, companyId } = await requireCompany(request, deps);
    const rawLimit = new URL(request.url).searchParams.get("limit");
    const limit = rawLimit === null ? 50 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new ApiError(400, "INVALID_QUERY");

    const [documents, maintenance] = await Promise.all([
      deps.engine.can(companyId, user.role, "DOCUMENTS", "VIEW"),
      deps.engine.can(companyId, user.role, "VEHICLES", "VIEW"),
    ]);
    if (!documents && !maintenance) throw new ApiError(403, "FORBIDDEN");
    return jsonResponse(await loadReminders(deps, companyId, { documents, maintenance }, limit));
  });
}