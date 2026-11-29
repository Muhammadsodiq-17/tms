import type { PermissionAction, PermissionArea, Role } from "@prisma/client";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { LOCALE_COOKIE, resolveLocale, type AppLocale } from "@/lib/i18n";
import { requirePermission } from "@/server/auth/guards";
import { ApiError } from "@/server/http";
import { getDomainDeps } from "./deps";
import type { DomainDeps } from "./ports";

export interface PageContext {
  deps: DomainDeps;
  companyId: string;
  role: Role;
  locale: AppLocale;
}

export type PageAccess = { allowed: true; locale: AppLocale; ctx: PageContext } | { allowed: false; locale: AppLocale };

/**
 * Runs the same guard as the API on the server before a page loads any data: no session sends
 * the visitor to the login page, a missing permission shows a notice instead of data.
 */
export async function requirePageAccess(area: PermissionArea, action: PermissionAction): Promise<PageAccess> {
  const store = await cookies();
  const locale = resolveLocale(store.get(LOCALE_COOKIE)?.value);
  const deps = getDomainDeps();
  const request = new Request(`${deps.appUrl}/`, { headers: { cookie: store.toString() } });
  try {
    const auth = await requirePermission(area, action)(request, deps);
    return { allowed: true, locale, ctx: { deps, companyId: auth.companyId, role: auth.role, locale } };
  } catch (error) {
    if (error instanceof ApiError && error.status === 403 && error.code === "FORBIDDEN") {
      return { allowed: false, locale };
    }
    if (error instanceof ApiError) redirect("/login");
    throw error;
  }
}

/** Used only to decide which buttons to show; every action is checked again on the server. */
export function canDo(ctx: PageContext, area: PermissionArea, action: PermissionAction): Promise<boolean> {
  return ctx.deps.engine.can(ctx.companyId, ctx.role, area, action);
}