import { z } from "zod";
import { requireCompany } from "@/server/auth/guards";
import { hashToken } from "@/server/auth/session";
import { assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import { CODE_TTL_MS, generateLinkCode } from "./code";
import type { TelegramDeps } from "./ports";

const actionSchema = z.object({ action: z.enum(["create", "unlink"]) });

export function handleLinkStatus(request: Request, deps: TelegramDeps): Promise<Response> {
  return handle(async () => {
    const { user, companyId } = await requireCompany(request, deps);
    return jsonResponse(await deps.repo.status(companyId, user.id, deps.now()));
  });
}

/** The code appears only in the create response; the database keeps its hash. */
export function handleLinkAction(request: Request, deps: TelegramDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const { user, companyId } = await requireCompany(request, deps);
    const { action } = await readJson(request, actionSchema);
    if (action === "unlink") return jsonResponse({ removed: await deps.repo.unlink(companyId, user.id) });

    const code = generateLinkCode();
    const expiresAt = new Date(deps.now().getTime() + CODE_TTL_MS);
    await deps.repo.saveCode(companyId, user.id, hashToken(code), expiresAt);
    return jsonResponse({ code, expiresAt: expiresAt.toISOString() }, 201);
  });
}